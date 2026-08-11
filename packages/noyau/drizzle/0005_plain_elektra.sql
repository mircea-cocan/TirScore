PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_tireur` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`licence` text NOT NULL,
	`nom` text NOT NULL,
	`prenom` text NOT NULL,
	`sexe` text NOT NULL,
	`annee_naissance` integer NOT NULL,
	`club_id` integer NOT NULL,
	FOREIGN KEY (`club_id`) REFERENCES `club`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_tireur`("id", "licence", "nom", "prenom", "sexe", "annee_naissance", "club_id") SELECT "id", "licence", "nom", "prenom", "sexe", "annee_naissance", "club_id" FROM `tireur`;--> statement-breakpoint
DROP TABLE `tireur`;--> statement-breakpoint
ALTER TABLE `__new_tireur` RENAME TO `tireur`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `tireur_club_idx` ON `tireur` (`club_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tireur_licence_unique` ON `tireur` (`licence`);