ALTER TABLE `tireur` ADD `annee_naissance` integer;--> statement-breakpoint
UPDATE `tireur` SET `annee_naissance` = CAST(substr(`date_naissance`, 1, 4) AS INTEGER);
