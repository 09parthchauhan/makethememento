-- Designs may change only their owner (a guest design claimed by the customer),
-- template, edit settings and timestamp. File keys, size, id and created_at
-- are fixed at creation for every actor, so a design can never be pointed at
-- another design's storage objects. SELECT, INSERT and DELETE are unchanged.
REVOKE UPDATE ON "designs" FROM mm_app;--> statement-breakpoint
GRANT UPDATE ("customer_id", "guest_session_id", "product_template_id", "edit_settings", "updated_at") ON "designs" TO mm_app;
