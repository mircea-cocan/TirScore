PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_discipline_type_serie` (
	`discipline_id` integer NOT NULL,
	`type_serie_id` integer NOT NULL,
	`ordre` integer NOT NULL,
	PRIMARY KEY(`discipline_id`, `ordre`),
	FOREIGN KEY (`discipline_id`) REFERENCES `discipline`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`type_serie_id`) REFERENCES `type_serie`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_discipline_type_serie`("discipline_id", "type_serie_id", "ordre") SELECT "discipline_id", "type_serie_id", "ordre" FROM `discipline_type_serie`;--> statement-breakpoint
DROP TABLE `discipline_type_serie`;--> statement-breakpoint
ALTER TABLE `__new_discipline_type_serie` RENAME TO `discipline_type_serie`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_engagement` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tireur_id` integer NOT NULL,
	`match_id` integer NOT NULL,
	`discipline_id` integer NOT NULL,
	`poste_id` integer NOT NULL,
	`relais` integer,
	`total_calcule` real,
	`depart_config` text,
	`version` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`tireur_id`) REFERENCES `tireur`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`match_id`) REFERENCES `match`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`discipline_id`) REFERENCES `discipline`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`poste_id`) REFERENCES `poste`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_engagement`("id", "tireur_id", "match_id", "discipline_id", "poste_id", "relais", "total_calcule", "depart_config", "version") SELECT "id", "tireur_id", "match_id", "discipline_id", "poste_id", "relais", "total_calcule", "depart_config", "version" FROM `engagement`;--> statement-breakpoint
DROP TABLE `engagement`;--> statement-breakpoint
ALTER TABLE `__new_engagement` RENAME TO `engagement`;--> statement-breakpoint
CREATE INDEX `engagement_match_idx` ON `engagement` (`match_id`);--> statement-breakpoint
CREATE INDEX `engagement_discipline_idx` ON `engagement` (`discipline_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `engagement_tireur_match_unique` ON `engagement` (`tireur_id`,`match_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `engagement_match_poste_unique` ON `engagement` (`match_id`,`poste_id`);--> statement-breakpoint
CREATE TABLE `__new_match` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`competition_id` integer NOT NULL,
	`stand_id` integer NOT NULL,
	`moment` text NOT NULL,
	`libelle_creneau` text,
	FOREIGN KEY (`competition_id`) REFERENCES `competition`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`stand_id`) REFERENCES `stand`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_match`("id", "competition_id", "stand_id", "moment", "libelle_creneau") SELECT "id", "competition_id", "stand_id", "moment", "libelle_creneau" FROM `match`;--> statement-breakpoint
DROP TABLE `match`;--> statement-breakpoint
ALTER TABLE `__new_match` RENAME TO `match`;--> statement-breakpoint
CREATE INDEX `match_competition_idx` ON `match` (`competition_id`);--> statement-breakpoint
CREATE TABLE `__new_match_discipline` (
	`match_id` integer NOT NULL,
	`discipline_id` integer NOT NULL,
	PRIMARY KEY(`match_id`, `discipline_id`),
	FOREIGN KEY (`match_id`) REFERENCES `match`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`discipline_id`) REFERENCES `discipline`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_match_discipline`("match_id", "discipline_id") SELECT "match_id", "discipline_id" FROM `match_discipline`;--> statement-breakpoint
DROP TABLE `match_discipline`;--> statement-breakpoint
ALTER TABLE `__new_match_discipline` RENAME TO `match_discipline`;--> statement-breakpoint
CREATE TABLE `__new_poste` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`stand_id` integer NOT NULL,
	`numero` integer NOT NULL,
	FOREIGN KEY (`stand_id`) REFERENCES `stand`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_poste`("id", "stand_id", "numero") SELECT "id", "stand_id", "numero" FROM `poste`;--> statement-breakpoint
DROP TABLE `poste`;--> statement-breakpoint
ALTER TABLE `__new_poste` RENAME TO `poste`;--> statement-breakpoint
CREATE UNIQUE INDEX `poste_stand_numero_unique` ON `poste` (`stand_id`,`numero`);--> statement-breakpoint
CREATE TABLE `__new_serie` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`engagement_id` integer NOT NULL,
	`type_serie_id` integer NOT NULL,
	`ordre` integer NOT NULL,
	`temps` real,
	FOREIGN KEY (`engagement_id`) REFERENCES `engagement`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`type_serie_id`) REFERENCES `type_serie`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_serie`("id", "engagement_id", "type_serie_id", "ordre", "temps") SELECT "id", "engagement_id", "type_serie_id", "ordre", "temps" FROM `serie`;--> statement-breakpoint
DROP TABLE `serie`;--> statement-breakpoint
ALTER TABLE `__new_serie` RENAME TO `serie`;--> statement-breakpoint
CREATE UNIQUE INDEX `serie_engagement_ordre_unique` ON `serie` (`engagement_id`,`ordre`);--> statement-breakpoint
CREATE TABLE `__new_tireur` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`licence` text NOT NULL,
	`nom` text NOT NULL,
	`prenom` text NOT NULL,
	`sexe` text NOT NULL,
	`date_naissance` text NOT NULL,
	`club_id` integer NOT NULL,
	FOREIGN KEY (`club_id`) REFERENCES `club`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_tireur`("id", "licence", "nom", "prenom", "sexe", "date_naissance", "club_id") SELECT "id", "licence", "nom", "prenom", "sexe", "date_naissance", "club_id" FROM `tireur`;--> statement-breakpoint
DROP TABLE `tireur`;--> statement-breakpoint
ALTER TABLE `__new_tireur` RENAME TO `tireur`;--> statement-breakpoint
CREATE INDEX `tireur_club_idx` ON `tireur` (`club_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tireur_licence_unique` ON `tireur` (`licence`);