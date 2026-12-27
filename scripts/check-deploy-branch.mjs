import { execFileSync } from "node:child_process";

const allowedBranch = "release/kids-world-workforce";
let currentBranch = "";

try {
  currentBranch = execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
} catch (error) {
  console.error("Deployment blocked: unable to determine the checked-out Git branch.");
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

if (currentBranch !== allowedBranch) {
  console.error(
    [
      "Release operation blocked: only the reviewed Kids World Workforce release branch may be deployed or used for remote D1 migrations.",
      `Current branch: ${currentBranch || "(detached HEAD)"}`,
      `Required branch: ${allowedBranch}`,
      "Switch to release/kids-world-workforce only after review, backup and approval. Remote migrations are still a separate explicit operation; this guard does not create backups or run them automatically.",
    ].join("\n"),
  );
  process.exit(1);
}

console.log(`Release branch check passed: ${currentBranch}`);
