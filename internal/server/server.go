package server

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"log"
	"net/http"
	"regexp"
	"strings"
	"sync/atomic"
	"time"

	"github.com/animshamura/prodcannon/internal/config"
	"github.com/animshamura/prodcannon/internal/platform/auth"
	"github.com/animshamura/prodcannon/internal/platform/database"
	"github.com/animshamura/prodcannon/internal/platform/events"
	"github.com/animshamura/prodcannon/internal/platform/httpx"
	"github.com/animshamura/prodcannon/internal/platform/password"
	"github.com/redis/go-redis/v9"
)

type App struct {
	db     *sql.DB
	redis  *redis.Client
	pub    *events.Publisher
	tokens *auth.Manager
	cfg    config.Config

	// publishPausedUntil is a unix-nanosecond circuit breaker: after a failed
	// publish, inline outbox draining pauses briefly so a down broker does not
	// slow every write request.
	publishPausedUntil atomic.Int64
}
type Principal struct{ UserID, TenantID, Role string }
type contextKey string

const principalKey contextKey = "principal"

func (a *App) routes() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		httpx.JSON(w, 200, map[string]string{"status": "ok", "service": "prodcannon-api"})
	})
	m.HandleFunc("POST /v1/auth/register", a.register)
	m.HandleFunc("POST /v1/auth/login", a.login)
	m.HandleFunc("GET /internal/outbox", a.drainOutbox)
	m.Handle("/v1/", a.authenticate(http.HandlerFunc(a.dispatch)))
	var h http.Handler = securityHeaders(m)
	if a.cfg.InlineOutbox {
		h = a.drainAfterWrites(h)
	}
	return h
}
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}
func (a *App) authenticate(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw := httpx.Bearer(r)
		if raw == "" {
			httpx.Fail(w, 401, "bearer token required")
			return
		}
		c, e := a.tokens.Verify(raw)
		if e != nil {
			httpx.Fail(w, 401, "invalid or expired token")
			return
		}
		ctx := context.WithValue(r.Context(), principalKey, Principal{c.Subject, c.TenantID, c.Role})
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
func principal(r *http.Request) Principal { return r.Context().Value(principalKey).(Principal) }
func (a *App) register(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Organization string `json:"organization"`
		Slug         string `json:"slug"`
		Name         string `json:"name"`
		Email        string `json:"email"`
		Password     string `json:"password"`
	}
	if e := httpx.Decode(r, &in); e != nil {
		httpx.Fail(w, 400, "invalid JSON")
		return
	}
	in.Email = strings.ToLower(strings.TrimSpace(in.Email))
	if in.Organization == "" || !regexp.MustCompile(`^[a-z0-9][a-z0-9-]{2,39}$`).MatchString(in.Slug) || !strings.Contains(in.Email, "@") || len(in.Password) < 12 || in.Name == "" {
		httpx.Fail(w, 400, "organization, valid slug, name, email and password (12+ chars) are required")
		return
	}
	hash, e := password.Hash(in.Password)
	if e != nil {
		httpx.Fail(w, 500, "could not secure password")
		return
	}
	tx, e := a.db.BeginTx(r.Context(), nil)
	if e != nil {
		httpx.Fail(w, 500, "database error")
		return
	}
	defer tx.Rollback()
	var tenant, user string
	e = tx.QueryRowContext(r.Context(), `INSERT INTO tenants(name,slug) VALUES($1,$2) RETURNING id`, in.Organization, in.Slug).Scan(&tenant)
	if e != nil {
		httpx.Fail(w, 409, "organization slug already exists")
		return
	}
	e = tx.QueryRowContext(r.Context(), `INSERT INTO users(tenant_id,email,password_hash,full_name,role) VALUES($1,$2,$3,$4,'owner') RETURNING id`, tenant, in.Email, string(hash), in.Name).Scan(&user)
	if e != nil {
		httpx.Fail(w, 409, "account could not be created")
		return
	}
	if e = tx.Commit(); e != nil {
		httpx.Fail(w, 500, "registration failed")
		return
	}
	token, _ := a.tokens.Issue(user, tenant, "owner")
	httpx.JSON(w, 201, map[string]any{"access_token": token, "token_type": "Bearer", "expires_in": int(a.cfg.AccessTokenTTL.Seconds()), "tenant_id": tenant, "user_id": user})
}
func (a *App) login(w http.ResponseWriter, r *http.Request) {
	var in struct {
		TenantSlug string `json:"tenant_slug"`
		Email      string `json:"email"`
		Password   string `json:"password"`
	}
	if e := httpx.Decode(r, &in); e != nil {
		httpx.Fail(w, 400, "invalid JSON")
		return
	}
	var id, tenant, hash, role string
	e := a.db.QueryRowContext(r.Context(), `SELECT u.id,u.tenant_id,u.password_hash,u.role FROM users u JOIN tenants t ON t.id=u.tenant_id WHERE t.slug=$1 AND u.email=$2 AND u.active=true`, in.TenantSlug, strings.ToLower(strings.TrimSpace(in.Email))).Scan(&id, &tenant, &hash, &role)
	if e != nil || !password.Verify(hash, in.Password) {
		httpx.Fail(w, 401, "invalid credentials")
		return
	}
	token, _ := a.tokens.Issue(id, tenant, role)
	httpx.JSON(w, 200, map[string]any{"access_token": token, "token_type": "Bearer", "expires_in": int(a.cfg.AccessTokenTTL.Seconds())})
}
func (a *App) dispatch(w http.ResponseWriter, r *http.Request) {
	p := principal(r)
	if r.Method != http.MethodGet && p.Role == "viewer" {
		httpx.Fail(w, 403, "viewer role is read-only")
		return
	}
	switch {
	case r.URL.Path == "/v1/me" && r.Method == "GET":
		httpx.JSON(w, 200, p)
	case r.URL.Path == "/v1/products" && r.Method == "POST":
		a.createProduct(w, r, p)
	case r.URL.Path == "/v1/products" && r.Method == "GET":
		a.listProducts(w, r, p)
	case r.URL.Path == "/v1/batches" && r.Method == "POST":
		a.createBatch(w, r, p)
	case r.URL.Path == "/v1/warehouses" && r.Method == "POST":
		a.createWarehouse(w, r, p)
	case r.URL.Path == "/v1/inventory/adjust" && r.Method == "POST":
		a.adjustInventory(w, r, p)
	case r.URL.Path == "/v1/shipments" && r.Method == "POST":
		a.createShipment(w, r, p)
	case strings.HasPrefix(r.URL.Path, "/v1/shipments/") && strings.HasSuffix(r.URL.Path, "/dispatch") && r.Method == "POST":
		a.dispatchShipment(w, r, p)
	case strings.HasPrefix(r.URL.Path, "/v1/trace/batches/") && r.Method == "GET":
		a.traceBatch(w, r, p)
	case r.URL.Path == "/v1/recalls" && r.Method == "POST":
		a.createRecall(w, r, p)
	case r.URL.Path == "/v1/recalls" && r.Method == "GET":
		a.listRecalls(w, r, p)
	case r.URL.Path == "/v1/audit" && r.Method == "GET":
		a.listAudit(w, r, p)
	default:
		httpx.Fail(w, 404, "route not found")
	}
}
func (a *App) createProduct(w http.ResponseWriter, r *http.Request, p Principal) {
	var in struct {
		SKU          string `json:"sku"`
		Name         string `json:"name"`
		Description  string `json:"description"`
		Manufacturer string `json:"manufacturer"`
	}
	if e := httpx.Decode(r, &in); e != nil {
		httpx.Fail(w, 400, "invalid JSON")
		return
	}
	if in.SKU == "" || in.Name == "" {
		httpx.Fail(w, 400, "sku and name are required")
		return
	}
	var id string
	e := a.db.QueryRowContext(r.Context(), `INSERT INTO products(tenant_id,sku,name,description,manufacturer) VALUES($1,$2,$3,$4,$5) RETURNING id`, p.TenantID, in.SKU, in.Name, in.Description, in.Manufacturer).Scan(&id)
	if e != nil {
		httpx.Fail(w, 409, "SKU already exists or product is invalid")
		return
	}
	a.audit(r, p, "product.created", "product", id, nil)
	httpx.JSON(w, 201, map[string]string{"id": id})
}
func (a *App) listProducts(w http.ResponseWriter, r *http.Request, p Principal) {
	rows, e := a.db.QueryContext(r.Context(), `SELECT id,sku,name,description,manufacturer,created_at FROM products WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 200`, p.TenantID)
	if e != nil {
		httpx.Fail(w, 500, "database error")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, sku, name, desc, mfg string
		var at time.Time
		if rows.Scan(&id, &sku, &name, &desc, &mfg, &at) == nil {
			out = append(out, map[string]any{"id": id, "sku": sku, "name": name, "description": desc, "manufacturer": mfg, "created_at": at})
		}
	}
	httpx.JSON(w, 200, out)
}
func (a *App) createBatch(w http.ResponseWriter, r *http.Request, p Principal) {
	var in struct {
		ProductID        string `json:"product_id"`
		BatchCode        string `json:"batch_code"`
		ManufacturedAt   string `json:"manufactured_at"`
		ExpiresAt        string `json:"expires_at"`
		QuantityProduced int64  `json:"quantity_produced"`
	}
	if e := httpx.Decode(r, &in); e != nil {
		httpx.Fail(w, 400, "invalid JSON")
		return
	}
	if in.ProductID == "" || in.BatchCode == "" || in.QuantityProduced < 0 {
		httpx.Fail(w, 400, "product_id, batch_code and non-negative quantity_produced are required")
		return
	}
	var id string
	e := a.db.QueryRowContext(r.Context(), `INSERT INTO batches(tenant_id,product_id,batch_code,manufactured_at,expires_at,quantity_produced) SELECT $1,p.id,$3,NULLIF($4,'')::date,NULLIF($5,'')::date,$6 FROM products p WHERE p.id=$2 AND p.tenant_id=$1 RETURNING id`, p.TenantID, in.ProductID, in.BatchCode, in.ManufacturedAt, in.ExpiresAt, in.QuantityProduced).Scan(&id)
	if e != nil {
		httpx.Fail(w, 400, "product not found in this organization or invalid batch")
		return
	}
	a.audit(r, p, "batch.created", "batch", id, nil)
	httpx.JSON(w, 201, map[string]string{"id": id})
}
func (a *App) createWarehouse(w http.ResponseWriter, r *http.Request, p Principal) {
	var in struct {
		Name     string `json:"name"`
		Location string `json:"location"`
	}
	if e := httpx.Decode(r, &in); e != nil || in.Name == "" {
		httpx.Fail(w, 400, "valid name is required")
		return
	}
	var id string
	e := a.db.QueryRowContext(r.Context(), `INSERT INTO warehouses(tenant_id,name,location) VALUES($1,$2,$3) RETURNING id`, p.TenantID, in.Name, in.Location).Scan(&id)
	if e != nil {
		httpx.Fail(w, 500, "warehouse creation failed")
		return
	}
	httpx.JSON(w, 201, map[string]string{"id": id})
}
func (a *App) adjustInventory(w http.ResponseWriter, r *http.Request, p Principal) {
	var in struct {
		BatchID     string `json:"batch_id"`
		WarehouseID string `json:"warehouse_id"`
		Delta       int64  `json:"delta"`
		Reason      string `json:"reason"`
	}
	if e := httpx.Decode(r, &in); e != nil || in.Delta == 0 || in.Reason == "" {
		httpx.Fail(w, 400, "batch_id, warehouse_id, non-zero delta and reason are required")
		return
	}
	tx, e := a.db.BeginTx(r.Context(), nil)
	if e != nil {
		httpx.Fail(w, 500, "database error")
		return
	}
	defer tx.Rollback()
	_, e = tx.ExecContext(r.Context(), `INSERT INTO inventory(tenant_id,batch_id,warehouse_id,quantity) SELECT $1,b.id,w.id,0 FROM batches b,warehouses w WHERE b.id=$2 AND w.id=$3 AND b.tenant_id=$1 AND w.tenant_id=$1 ON CONFLICT(tenant_id,batch_id,warehouse_id) DO NOTHING`, p.TenantID, in.BatchID, in.WarehouseID, max64(in.Delta, 0))
	if e != nil {
		httpx.Fail(w, 400, "invalid inventory reference")
		return
	}
	res, e := tx.ExecContext(r.Context(), `UPDATE inventory SET quantity=quantity+$4,updated_at=now() WHERE tenant_id=$1 AND batch_id=$2 AND warehouse_id=$3 AND quantity+$4>=0 AND EXISTS (SELECT 1 FROM batches b WHERE b.id=$2 AND b.tenant_id=$1 AND b.status='active')`, p.TenantID, in.BatchID, in.WarehouseID, in.Delta)
	if e != nil {
		httpx.Fail(w, 500, "inventory update failed")
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		httpx.Fail(w, 409, "insufficient stock or invalid reference")
		return
	}
	if e = tx.Commit(); e != nil {
		httpx.Fail(w, 500, "inventory transaction failed")
		return
	}
	a.audit(r, p, "inventory.adjusted", "batch", in.BatchID, map[string]any{"delta": in.Delta, "reason": in.Reason})
	httpx.JSON(w, 200, map[string]string{"status": "adjusted"})
}
func (a *App) createShipment(w http.ResponseWriter, r *http.Request, p Principal) {
	var in struct {
		Reference         string `json:"reference"`
		OriginWarehouseID string `json:"origin_warehouse_id"`
		Destination       string `json:"destination"`
		Items             []struct {
			BatchID  string `json:"batch_id"`
			Quantity int64  `json:"quantity"`
		} `json:"items"`
	}
	if e := httpx.Decode(r, &in); e != nil || in.Reference == "" || in.OriginWarehouseID == "" || in.Destination == "" || len(in.Items) == 0 {
		httpx.Fail(w, 400, "reference, origin_warehouse_id, destination and items are required")
		return
	}
	tx, e := a.db.BeginTx(r.Context(), nil)
	if e != nil {
		httpx.Fail(w, 500, "database error")
		return
	}
	defer tx.Rollback()
	var id string
	e = tx.QueryRowContext(r.Context(), `INSERT INTO shipments(tenant_id,reference,origin_warehouse_id,destination) SELECT $1,$3,w.id,$4 FROM warehouses w WHERE w.id=$2 AND w.tenant_id=$1 RETURNING id`, p.TenantID, in.OriginWarehouseID, in.Reference, in.Destination).Scan(&id)
	if e != nil {
		httpx.Fail(w, 400, "invalid warehouse or duplicate reference")
		return
	}
	for _, it := range in.Items {
		if it.Quantity <= 0 {
			httpx.Fail(w, 400, "item quantities must be positive")
			return
		}
		res, er := tx.ExecContext(r.Context(), `INSERT INTO shipment_items(tenant_id,shipment_id,batch_id,quantity) SELECT $1,$2,b.id,$4 FROM batches b WHERE b.id=$3 AND b.tenant_id=$1`, p.TenantID, id, it.BatchID, it.Quantity)
		if er != nil {
			httpx.Fail(w, 400, "invalid batch")
			return
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			httpx.Fail(w, 400, "batch not found in this organization")
			return
		}
	}
	if e = tx.Commit(); e != nil {
		httpx.Fail(w, 500, "shipment transaction failed")
		return
	}
	httpx.JSON(w, 201, map[string]string{"id": id, "status": "draft"})
}
func (a *App) dispatchShipment(w http.ResponseWriter, r *http.Request, p Principal) {
	id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/v1/shipments/"), "/dispatch")
	id = strings.Trim(id, "/")
	tx, e := a.db.BeginTx(r.Context(), nil)
	if e != nil {
		httpx.Fail(w, 500, "database error")
		return
	}
	defer tx.Rollback()
	var origin string
	e = tx.QueryRowContext(r.Context(), `SELECT origin_warehouse_id FROM shipments WHERE id=$1 AND tenant_id=$2 AND status='draft' FOR UPDATE`, id, p.TenantID).Scan(&origin)
	if e != nil {
		httpx.Fail(w, 404, "draft shipment not found")
		return
	}
	rows, e := tx.QueryContext(r.Context(), `SELECT batch_id,quantity FROM shipment_items WHERE shipment_id=$1 AND tenant_id=$2`, id, p.TenantID)
	if e != nil {
		httpx.Fail(w, 500, "database error")
		return
	}
	type item struct {
		b string
		q int64
	}
	items := []item{}
	for rows.Next() {
		var it item
		if rows.Scan(&it.b, &it.q) == nil {
			items = append(items, it)
		}
	}
	rows.Close()
	if len(items) == 0 {
		httpx.Fail(w, 400, "shipment has no items")
		return
	}
	for _, it := range items {
		res, er := tx.ExecContext(r.Context(), `UPDATE inventory SET quantity=quantity-$4,updated_at=now() WHERE tenant_id=$1 AND batch_id=$2 AND warehouse_id=$3 AND quantity >= $4 AND EXISTS (SELECT 1 FROM batches b WHERE b.id=$2 AND b.tenant_id=$1 AND b.status='active')`, p.TenantID, it.b, origin, it.q)
		if er != nil {
			httpx.Fail(w, 500, "inventory update failed")
			return
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			httpx.Fail(w, 409, "insufficient inventory for batch "+it.b)
			return
		}
	}
	_, e = tx.ExecContext(r.Context(), `UPDATE shipments SET status='dispatched',dispatched_at=now() WHERE id=$1 AND tenant_id=$2`, id, p.TenantID)
	if e != nil {
		httpx.Fail(w, 500, "dispatch failed")
		return
	}
	a.insertOutbox(r, tx, p, "shipment.dispatched", id, map[string]string{"shipment_id": id})
	if e = tx.Commit(); e != nil {
		httpx.Fail(w, 500, "dispatch transaction failed")
		return
	}
	httpx.JSON(w, 200, map[string]string{"id": id, "status": "dispatched"})
}
func (a *App) traceBatch(w http.ResponseWriter, r *http.Request, p Principal) {
	id := strings.TrimPrefix(r.URL.Path, "/v1/trace/batches/")
	var batch map[string]any
	var code, product, name, status string
	var qty int64
	e := a.db.QueryRowContext(r.Context(), `SELECT b.batch_code,p.sku,p.name,b.status,b.quantity_produced FROM batches b JOIN products p ON p.id=b.product_id WHERE b.id=$1 AND b.tenant_id=$2`, id, p.TenantID).Scan(&code, &product, &name, &status, &qty)
	if e != nil {
		httpx.Fail(w, 404, "batch not found")
		return
	}
	batch = map[string]any{"batch_id": id, "batch_code": code, "sku": product, "product": name, "status": status, "quantity_produced": qty}
	rows, e := a.db.QueryContext(r.Context(), `SELECT s.id,s.reference,s.destination,s.status,si.quantity,s.created_at FROM shipment_items si JOIN shipments s ON s.id=si.shipment_id WHERE si.batch_id=$1 AND si.tenant_id=$2 ORDER BY s.created_at`, id, p.TenantID)
	if e != nil {
		httpx.Fail(w, 500, "trace query failed")
		return
	}
	defer rows.Close()
	shipments := []map[string]any{}
	for rows.Next() {
		var sid, ref, dest, st string
		var q int64
		var at time.Time
		if rows.Scan(&sid, &ref, &dest, &st, &q, &at) == nil {
			shipments = append(shipments, map[string]any{"shipment_id": sid, "reference": ref, "destination": dest, "status": st, "quantity": q, "created_at": at})
		}
	}
	batch["shipments"] = shipments
	httpx.JSON(w, 200, batch)
}
func (a *App) createRecall(w http.ResponseWriter, r *http.Request, p Principal) {
	if p.Role != "owner" && p.Role != "admin" && p.Role != "manager" {
		httpx.Fail(w, 403, "insufficient role")
		return
	}
	var in struct {
		RecallNumber string   `json:"recall_number"`
		Title        string   `json:"title"`
		Reason       string   `json:"reason"`
		Severity     string   `json:"severity"`
		BatchIDs     []string `json:"batch_ids"`
	}
	if e := httpx.Decode(r, &in); e != nil || in.RecallNumber == "" || in.Title == "" || in.Reason == "" || len(in.BatchIDs) == 0 || !oneOf(in.Severity, "low", "medium", "high", "critical") {
		httpx.Fail(w, 400, "recall_number, title, reason, severity and batch_ids are required")
		return
	}
	tx, e := a.db.BeginTx(r.Context(), nil)
	if e != nil {
		httpx.Fail(w, 500, "database error")
		return
	}
	defer tx.Rollback()
	var id string
	e = tx.QueryRowContext(r.Context(), `INSERT INTO recalls(tenant_id,recall_number,title,reason,severity,initiated_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`, p.TenantID, in.RecallNumber, in.Title, in.Reason, in.Severity, p.UserID).Scan(&id)
	if e != nil {
		httpx.Fail(w, 409, "recall number already exists or invalid")
		return
	}
	for _, bid := range in.BatchIDs {
		res, er := tx.ExecContext(r.Context(), `INSERT INTO recall_batches(tenant_id,recall_id,batch_id) SELECT $1,$2,b.id FROM batches b WHERE b.id=$3 AND b.tenant_id=$1`, p.TenantID, id, bid)
		if er != nil {
			httpx.Fail(w, 400, "invalid batch reference")
			return
		}
		n, _ := res.RowsAffected()
		if n == 0 {
			httpx.Fail(w, 400, "batch not found in this organization")
			return
		}
		_, er = tx.ExecContext(r.Context(), `UPDATE batches SET status='recalled' WHERE id=$1 AND tenant_id=$2`, bid, p.TenantID)
		if er != nil {
			httpx.Fail(w, 500, "batch status update failed")
			return
		}
	}
	a.insertOutbox(r, tx, p, "recall.initiated", id, map[string]any{"recall_id": id, "batch_ids": in.BatchIDs, "severity": in.Severity})
	if e = tx.Commit(); e != nil {
		httpx.Fail(w, 500, "recall transaction failed")
		return
	}
	a.audit(r, p, "recall.initiated", "recall", id, map[string]string{"severity": in.Severity})
	httpx.JSON(w, 201, map[string]string{"id": id, "status": "open"})
}
func (a *App) listRecalls(w http.ResponseWriter, r *http.Request, p Principal) {
	rows, e := a.db.QueryContext(r.Context(), `SELECT id,recall_number,title,reason,severity,status,created_at FROM recalls WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 200`, p.TenantID)
	if e != nil {
		httpx.Fail(w, 500, "database error")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, num, title, reason, sev, status string
		var at time.Time
		if rows.Scan(&id, &num, &title, &reason, &sev, &status, &at) == nil {
			out = append(out, map[string]any{"id": id, "recall_number": num, "title": title, "reason": reason, "severity": sev, "status": status, "created_at": at})
		}
	}
	httpx.JSON(w, 200, out)
}
func (a *App) listAudit(w http.ResponseWriter, r *http.Request, p Principal) {
	rows, e := a.db.QueryContext(r.Context(), `SELECT id,actor_id,action,resource_type,resource_id,metadata,created_at FROM audit_logs WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100`, p.TenantID)
	if e != nil {
		httpx.Fail(w, 500, "database error")
		return
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, actor, action, typ, rid string
		var meta []byte
		var at time.Time
		if rows.Scan(&id, &actor, &action, &typ, &rid, &meta, &at) == nil {
			var m any
			_ = json.Unmarshal(meta, &m)
			out = append(out, map[string]any{"id": id, "actor_id": actor, "action": action, "resource_type": typ, "resource_id": rid, "metadata": m, "created_at": at})
		}
	}
	httpx.JSON(w, 200, out)
}
func (a *App) audit(r *http.Request, p Principal, action, typ, id string, meta any) {
	b, _ := json.Marshal(metaOrEmpty(meta))
	_, e := a.db.ExecContext(r.Context(), `INSERT INTO audit_logs(tenant_id,actor_id,action,resource_type,resource_id,metadata) VALUES($1,$2,$3,$4,$5,$6)`, p.TenantID, p.UserID, action, typ, id, b)
	if e != nil {
		log.Printf("audit write failed: %v", e)
	}
}
func (a *App) insertOutbox(r *http.Request, tx *sql.Tx, p Principal, typ, id string, data any) {
	b, _ := json.Marshal(data)
	_, _ = tx.ExecContext(r.Context(), `INSERT INTO outbox_events(tenant_id,event_type,aggregate_id,payload) VALUES($1,$2,$3,$4)`, p.TenantID, typ, id, b)
}
func metaOrEmpty(v any) any {
	if v == nil {
		return map[string]any{}
	}
	return v
}
func max64(a, b int64) int64 {
	if a > b {
		return a
	}
	return b
}
func oneOf(s string, values ...string) bool {
	for _, v := range values {
		if s == v {
			return true
		}
	}
	return false
}

// New wires the application together. Call Close when finished.
func New(ctx context.Context, cfg config.Config) (*App, error) {
	db, err := database.Open(ctx, cfg.DatabaseURL, cfg.DBMaxConns)
	if err != nil {
		return nil, err
	}
	rdb := newRedis(cfg)
	pingCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if err = rdb.Ping(pingCtx).Err(); err != nil {
		log.Printf("redis unavailable: %v", err)
	}
	return &App{
		db:     db,
		redis:  rdb,
		pub:    events.NewPublisher(cfg.KafkaBrokers),
		tokens: auth.New(cfg.JWTSecret, cfg.JWTIssuer, cfg.AccessTokenTTL),
		cfg:    cfg,
	}, nil
}

// Close releases the database, Redis and Kafka connections.
func (a *App) Close() {
	_ = a.pub.Close()
	_ = a.redis.Close()
	_ = a.db.Close()
}

// Handler returns the HTTP handler for every API route.
func (a *App) Handler() http.Handler { return a.routes() }

// RunOutbox publishes outbox events in a loop until ctx ends. Use it for
// long-running servers; serverless deployments use inline draining instead.
func (a *App) RunOutbox(ctx context.Context) { events.RunOutbox(ctx, a.db, a.pub) }

// newRedis accepts host:port (plus REDIS_PASSWORD) or a full redis:// or
// rediss:// URL, which is what managed providers such as Upstash hand out.
func newRedis(cfg config.Config) *redis.Client {
	if strings.HasPrefix(cfg.RedisAddr, "redis://") || strings.HasPrefix(cfg.RedisAddr, "rediss://") {
		opt, err := redis.ParseURL(cfg.RedisAddr)
		if err == nil {
			return redis.NewClient(opt)
		}
		log.Printf("invalid REDIS_ADDR url: %v", err)
	}
	return redis.NewClient(&redis.Options{Addr: cfg.RedisAddr, Password: cfg.RedisPassword})
}

// statusWriter remembers the status code a handler wrote.
type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

// drainAfterWrites publishes pending outbox events right after a successful
// write request. A serverless function has no background goroutine, so this
// replaces the polling loop. Events that fail stay in the outbox and are
// retried by the next write or by the scheduled /internal/outbox call.
func (a *App) drainAfterWrites(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)
		if r.Method == http.MethodGet || r.Method == http.MethodHead || r.Method == http.MethodOptions {
			return
		}
		if sw.status >= 400 || strings.HasPrefix(r.URL.Path, "/v1/auth/") {
			return
		}
		if time.Now().UnixNano() < a.publishPausedUntil.Load() {
			return
		}
		sw.Flush()
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		_, failed, _ := events.DrainOnce(ctx, a.db, a.pub, 20, 1)
		if failed > 0 {
			a.publishPausedUntil.Store(time.Now().Add(time.Minute).UnixNano())
		}
	})
}

// drainOutbox is the scheduled retry endpoint. It requires CRON_SECRET, which
// Vercel Cron sends automatically as a bearer token.
func (a *App) drainOutbox(w http.ResponseWriter, r *http.Request) {
	secret := a.cfg.CronSecret
	got := httpx.Bearer(r)
	if secret == "" || subtle.ConstantTimeCompare([]byte(got), []byte(secret)) != 1 {
		httpx.Fail(w, 401, "unauthorized")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()
	published, failed, err := events.DrainOnce(ctx, a.db, a.pub, 200, 3)
	if err != nil {
		log.Printf("outbox drain: %v", err)
		httpx.Fail(w, 500, "outbox drain failed")
		return
	}
	httpx.JSON(w, 200, map[string]int{"published": published, "failed": failed})
}
