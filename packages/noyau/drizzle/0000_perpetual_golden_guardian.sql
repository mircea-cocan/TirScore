CREATE TABLE `club` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`nom` text NOT NULL,
	`affiliation` text
);
--> statement-breakpoint
CREATE TABLE `competition` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`nom` text NOT NULL,
	`type` text NOT NULL,
	`annee` integer NOT NULL,
	`classement_config` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `coup` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`serie_id` integer NOT NULL,
	`ordre` integer NOT NULL,
	`valeur` real,
	FOREIGN KEY (`serie_id`) REFERENCES `serie`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `coup_serie_ordre_unique` ON `coup` (`serie_id`,`ordre`);--> statement-breakpoint
CREATE TABLE `discipline` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`nom` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `discipline_type_serie` (
	`discipline_id` integer NOT NULL,
	`type_serie_id` integer NOT NULL,
	`ordre` integer NOT NULL,
	PRIMARY KEY(`discipline_id`, `ordre`),
	FOREIGN KEY (`discipline_id`) REFERENCES `discipline`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`type_serie_id`) REFERENCES `type_serie`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `engagement` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tireur_id` integer NOT NULL,
	`match_id` integer NOT NULL,
	`discipline_id` integer NOT NULL,
	`poste_id` integer NOT NULL,
	`relais` integer,
	`total_calcule` real,
	`depart_config` text,
	`version` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`tireur_id`) REFERENCES `tireur`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`match_id`) REFERENCES `match`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`discipline_id`) REFERENCES `discipline`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`poste_id`) REFERENCES `poste`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `engagement_match_idx` ON `engagement` (`match_id`);--> statement-breakpoint
CREATE INDEX `engagement_discipline_idx` ON `engagement` (`discipline_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `engagement_tireur_match_unique` ON `engagement` (`tireur_id`,`match_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `engagement_match_poste_unique` ON `engagement` (`match_id`,`poste_id`);--> statement-breakpoint
CREATE TABLE `match` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`competition_id` integer NOT NULL,
	`stand_id` integer NOT NULL,
	`moment` text NOT NULL,
	`libelle_creneau` text,
	FOREIGN KEY (`competition_id`) REFERENCES `competition`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`stand_id`) REFERENCES `stand`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `match_competition_idx` ON `match` (`competition_id`);--> statement-breakpoint
CREATE TABLE `match_discipline` (
	`match_id` integer NOT NULL,
	`discipline_id` integer NOT NULL,
	PRIMARY KEY(`match_id`, `discipline_id`),
	FOREIGN KEY (`match_id`) REFERENCES `match`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`discipline_id`) REFERENCES `discipline`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `poste` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`stand_id` integer NOT NULL,
	`numero` integer NOT NULL,
	FOREIGN KEY (`stand_id`) REFERENCES `stand`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `poste_stand_numero_unique` ON `poste` (`stand_id`,`numero`);--> statement-breakpoint
CREATE TABLE `serie` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`engagement_id` integer NOT NULL,
	`type_serie_id` integer NOT NULL,
	`ordre` integer NOT NULL,
	`temps` real,
	FOREIGN KEY (`engagement_id`) REFERENCES `engagement`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`type_serie_id`) REFERENCES `type_serie`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `serie_engagement_ordre_unique` ON `serie` (`engagement_id`,`ordre`);--> statement-breakpoint
CREATE TABLE `stand` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`nom` text NOT NULL,
	`distance` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tireur` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`licence` text NOT NULL,
	`nom` text NOT NULL,
	`prenom` text NOT NULL,
	`sexe` text NOT NULL,
	`date_naissance` text NOT NULL,
	`club_id` integer NOT NULL,
	FOREIGN KEY (`club_id`) REFERENCES `club`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `tireur_club_idx` ON `tireur` (`club_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tireur_licence_unique` ON `tireur` (`licence`);--> statement-breakpoint
CREATE TABLE `type_serie` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`nom` text NOT NULL,
	`famille_score` text NOT NULL,
	`cible` text,
	`nb_coups` integer NOT NULL,
	`nb_coups_retenus` integer,
	`scoring_config` text NOT NULL
);
