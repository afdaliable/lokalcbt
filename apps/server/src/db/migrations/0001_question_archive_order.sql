ALTER TABLE `questions` ADD `sort_order` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `questions` ADD `archived_at` integer;--> statement-breakpoint
WITH ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY bank_id ORDER BY created_at, id) AS position
  FROM questions
)
UPDATE questions SET sort_order = (SELECT position FROM ranked WHERE ranked.id = questions.id);