# 01 · ERD

Sơ đồ quan hệ của 38 bảng module thẻ, chia theo khối. Bảng ngoài module (in trong sơ đồ nhưng không thuộc 38 bảng) là dữ liệu dùng chung của ParkOS: `parking_lots`, `partners`, `customers`, `vehicles`, `organizations`, `staff`, `tickets`, `devices`, `cashier_shifts`, `parking_sessions`. Các cột `created_by`, `updated_by`, `*_by` trỏ tới `users` được lược bỏ khỏi sơ đồ cho dễ đọc; chi tiết cột ở [02 · Từ điển dữ liệu](02-tu-dien-du-lieu.md).

## Toàn cảnh

```mermaid
flowchart LR
  subgraph MASTER[Danh mục]
    card_types; card_technologies; card_formats; card_providers; card_products; card_policies; card_fee_policies; access_profiles
  end
  subgraph STOCK[Kho và phân bổ]
    card_warehouses; card_batches; cards; card_stock_transactions; card_distribution_orders
  end
  subgraph ISSUE[Cấp và gán]
    card_issuance_requests; card_issuances; card_assignments
  end
  subgraph ENT[Quyền gửi xe]
    parking_entitlements; entitlement_cards; entitlement_vehicles; entitlement_sites
  end
  subgraph GATE[Ra vào]
    card_access_events; card_access_decisions; card_readers; card_sync_jobs
  end
  subgraph SHARED[Dữ liệu dùng chung ParkOS]
    parking_lots; partners; customers; vehicles; organizations; staff; tickets
  end
  card_products --> cards
  card_warehouses --> cards
  cards --> card_issuances --> card_assignments
  card_assignments --> customers & vehicles & organizations & staff
  cards --> entitlement_cards --> parking_entitlements
  parking_entitlements --> tickets
  parking_entitlements --> parking_lots
  cards --> card_access_events --> card_access_decisions
  card_access_events --> parking_entitlements
  card_sync_jobs --> parking_lots
  card_warehouses --> partners & parking_lots
```

Một thẻ vật lý (`cards`) có nhiều lần cấp (`card_issuances`) và nhiều lần gán (`card_assignments`) theo thời gian nhưng tại mỗi thời điểm chỉ có **một lần gán chính đang hiệu lực** (unique index `card_assignments_one_primary_active`). Quyền gửi xe nằm riêng ở `parking_entitlements` và gắn với thẻ qua `entitlement_cards`.

### A. Danh mục và chính sách

```mermaid
erDiagram
  access_profiles ||--o{ access_profile_rules : "profile_id"
  card_formats ||--o{ card_products : "format_id"
  card_policies ||--o{ card_policy_rules : "policy_id"
  card_providers ||--o{ card_products : "provider_id"
  card_technologies ||--o{ card_formats : "technology_id"
  card_technologies ||--o{ card_products : "technology_id"
  card_types ||--o{ card_fee_policies : "card_type_id"
  card_types ||--o{ card_policies : "card_type_id"
  card_types ||--o{ card_products : "card_type_id"
  parking_lots ||--o{ access_profiles : "lot_id"
  parking_lots ||--o{ card_fee_policies : "lot_id"
  parking_lots ||--o{ card_policies : "lot_id"
  partners ||--o{ access_profiles : "partner_id"
  partners ||--o{ card_fee_policies : "partner_id"
  partners ||--o{ card_policies : "partner_id"
```

### B. Kho và phân bổ

```mermaid
erDiagram
  card_batches ||--o{ cards : "batch_id"
  card_distribution_orders ||--o{ card_distribution_items : "order_id"
  card_warehouses ||--o{ card_batches : "warehouse_id"
  card_warehouses ||--o{ card_distribution_orders : "from_warehouse_id"
  card_warehouses ||--o{ card_distribution_orders : "to_warehouse_id"
  card_warehouses ||--o{ card_stock_transactions : "from_warehouse_id"
  card_warehouses ||--o{ card_stock_transactions : "to_warehouse_id"
  card_warehouses ||--o{ cards : "current_warehouse_id"
  cards ||--o{ card_distribution_items : "card_id"
  cards ||--o{ card_stock_transactions : "card_id"
  parking_lots ||--o{ card_warehouses : "lot_id"
  partners ||--o{ card_warehouses : "partner_id"
  partners ||--o{ cards : "issuer_partner_id"
```

### C. Cấp thẻ và gán thẻ

```mermaid
erDiagram
  card_issuance_requests ||--o{ card_issuance_approvals : "request_id"
  card_issuance_requests ||--o{ card_issuances : "request_id"
  card_issuances ||--o{ card_assignments : "issuance_id"
  customers ||--o{ card_assignments : "customer_id"
  customers ||--o{ card_issuance_requests : "customer_id"
  customers ||--o{ card_issuances : "customer_id"
  organizations ||--o{ card_assignments : "employer_organization_id"
  organizations ||--o{ card_assignments : "organization_id"
  organizations ||--o{ card_issuance_requests : "organization_id"
  organizations ||--o{ card_issuances : "organization_id"
  parking_lots ||--o{ card_assignments : "lot_id"
  parking_lots ||--o{ card_issuance_requests : "lot_id"
  parking_lots ||--o{ card_issuances : "lot_id"
  partners ||--o{ card_issuance_requests : "partner_id"
  partners ||--o{ card_issuances : "partner_id"
  staff ||--o{ card_assignments : "staff_id"
  staff ||--o{ card_issuance_requests : "staff_id"
  staff ||--o{ card_issuances : "staff_id"
  tickets ||--o{ card_issuance_requests : "ticket_id"
  vehicles ||--o{ card_assignments : "vehicle_id"
  vehicles ||--o{ card_issuance_requests : "vehicle_id"
  vehicles ||--o{ card_issuances : "vehicle_id"
```

### D. Quyền gửi xe

```mermaid
erDiagram
  card_pass_policies ||--o{ parking_entitlements : "card_pass_policy_id"
  customers ||--o{ parking_entitlements : "customer_id"
  organizations ||--o{ parking_entitlements : "organization_id"
  parking_entitlements ||--o{ entitlement_cards : "entitlement_id"
  parking_entitlements ||--o{ entitlement_history : "entitlement_id"
  parking_entitlements ||--o{ entitlement_schedules : "entitlement_id"
  parking_entitlements ||--o{ entitlement_sites : "entitlement_id"
  parking_entitlements ||--o{ entitlement_usage : "entitlement_id"
  parking_entitlements ||--o{ entitlement_vehicles : "entitlement_id"
  parking_lots ||--o{ entitlement_sites : "lot_id"
  parking_lots ||--o{ entitlement_usage : "lot_id"
  parking_lots ||--o{ parking_entitlements : "lot_id"
  partners ||--o{ parking_entitlements : "partner_id"
  staff ||--o{ parking_entitlements : "staff_id"
  tickets ||--o{ parking_entitlements : "ticket_id"
  vehicles ||--o{ entitlement_vehicles : "vehicle_id"
  vehicles ||--o{ parking_entitlements : "vehicle_id"
```

### E. Vòng đời thẻ

```mermaid
erDiagram
  parking_lots ||--o{ card_incident_reports : "lot_id"
  parking_lots ||--o{ card_replacements : "lot_id"
  parking_lots ||--o{ card_returns : "lot_id"
```

### F. Ra vào, đầu đọc và đồng bộ

```mermaid
erDiagram
  devices ||--o{ card_readers : "device_id"
  parking_lots ||--o{ card_access_events : "lot_id"
  parking_lots ||--o{ card_readers : "lot_id"
  parking_lots ||--o{ card_sync_jobs : "lot_id"
```

### G. Phí, cọc và nhật ký

```mermaid
erDiagram
  cashier_shifts ||--o{ card_fee_transactions : "cashier_shift_id"
  parking_lots ||--o{ card_deposits : "lot_id"
  parking_lots ||--o{ card_fee_transactions : "lot_id"
  partners ||--o{ card_fee_transactions : "partner_id"
```
