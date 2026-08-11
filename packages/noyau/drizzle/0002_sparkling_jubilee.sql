ALTER TABLE `competition` ADD `active` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `competition_active_unique` ON `competition` (`active`) WHERE "competition"."active" = 1;--> statement-breakpoint
ALTER TABLE `match` ADD `epingle` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `match_stand_idx` ON `match` (`stand_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `match_epingle_stand_unique` ON `match` (`stand_id`) WHERE "match"."epingle" = 1;