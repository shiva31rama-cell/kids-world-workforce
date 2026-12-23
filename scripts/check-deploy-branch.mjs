import { execFileSync } from "node:child_process";

const allowedBranch = "feature/centralized-biometric-attendance";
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
      "Deployment blocked: this repository contains legacy and experimental branches with different attendance implementations.",
      `Current branch: ${currentBranch || "(detached HEAD)"}`,
      `Required branch: ${allowedBranch}`,
      "Switch to the verified implementation branch before building or deploying. This guard does not apply database migrations.",
    ].join("\\n"),
  );
  process.exit(1);
}

console.log(`Deployment branch check passed: ${currentBranch}`);
