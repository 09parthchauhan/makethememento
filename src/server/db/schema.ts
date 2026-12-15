// Drizzle schema. Every table has forced row-level security: policies sit next
// to each table, and the mm_app role, grants and FORCE settings live in the
// custom migrations 0000_mm_app_role.sql, 0002_privileges.sql,
// 0003_designs_update_columns.sql and 0005_catalogue_privileges.sql.
export * from "./schema/audit";
export * from "./schema/auth";
export * from "./schema/catalog";
export * from "./schema/designs";
export * from "./schema/orders";
export * from "./schema/support";
