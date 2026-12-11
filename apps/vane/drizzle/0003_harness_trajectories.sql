CREATE TABLE `harness_trajectories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`runId` text NOT NULL,
	`chatId` text NOT NULL,
	`messageId` text NOT NULL,
	`recursionMode` text DEFAULT 'parallel' NOT NULL,
	`k` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`trajectoryDir` text DEFAULT '' NOT NULL,
	`summaryJson` text DEFAULT '{}' NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `harness_trajectories_runId_unique` ON `harness_trajectories` (`runId`);
--> statement-breakpoint
CREATE INDEX `harness_trajectories_messageId_idx` ON `harness_trajectories` (`messageId`);
--> statement-breakpoint
CREATE INDEX `harness_trajectories_chatId_idx` ON `harness_trajectories` (`chatId`);
