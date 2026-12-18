import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const root = process.cwd();
const [, , command, ...args] = process.argv;
const version = JSON.parse(
    readFileSync(new URL("../vapor3d-sdk/package.json", import.meta.url), "utf-8"),
).version;

const git = (...gitArgs) =>
    execFileSync("git", ["-C", root, ...gitArgs], {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "inherit"],
    }).trim();

const gitOk = (...gitArgs) => {
    try {
        git(...gitArgs);
        return true;
    } catch {
        return false;
    }
};

const TAG = `v${version}`;
const SEMVER = /^\d+(\.\d+)+$/;

function requireCleanTree() {
    if (git("status", "--porcelain")) {
        console.error("Working tree is not clean. Commit your changes first.");
        process.exit(1);
    }
}

switch (command) {
    case "version":
        console.log(version);
        break;

    case "check":
        if (!SEMVER.test(version)) {
            console.error(`Invalid version "${version}" in vapor3d-sdk/package.json.`);
            process.exit(1);
        }
        console.log(`Version ${version} is valid.`);
        break;


    case "notes": {
        const file = `${root}changelogs/${TAG}.md`;
        try {
            process.stdout.write(readFileSync(file, "utf-8"));
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
            const previous = git("describe", "--tags", "--abbrev=0", "--match", "v*", "--exclude", TAG, "HEAD");
            process.stdout.write(
                git("log", `${previous}..HEAD`, "--pretty=format:- %s (%h)"),
            );
        }
        break;
    }

    case "tag":
        requireCleanTree();
        if (!SEMVER.test(version)) {
            console.error(`Invalid version "${version}" in vapor3d-sdk/package.json.`);
            process.exit(1);
        }
        if (git("rev-parse", "--verify", "--quiet", `refs/tags/${TAG}`)) {
            console.error(`Tag ${TAG} already exists.`);
            process.exit(1);
        }
        git("tag", "-a", TAG, "-m", `Release ${TAG}`);
        console.log(`Tagged ${TAG}`);
        break;

    case "push": {
        requireCleanTree();
        if (!SEMVER.test(version)) {
            console.error(`Invalid version "${version}" in vapor3d-sdk/package.json.`);
            process.exit(1);
        }
        if (git("branch", "--show-current") !== "main") {
            console.error("Release tags must be created on main.");
            process.exit(1);
        }
        if (!gitOk("rev-parse", "--verify", "--quiet", "refs/remotes/origin/main")) {
            console.error('Could not find "origin/main". Run "git fetch origin main" first.');
            process.exit(1);
        }
        if (!process.argv.includes("--no-fetch")) {
            git("fetch", "origin", "main");
            const behind = git("rev-list", "--count", "HEAD..origin/main");
            if (behind !== "0") {
                console.error(`Local main is ${behind} commit(s) behind origin/main. Pull first.`);
                process.exit(1);
            }
        }
        const tagExistsLocally = () => gitOk("rev-parse", "--verify", "--quiet", `refs/tags/${TAG}`);
        if (tagExistsLocally()) {
            if (git("rev-parse", `${TAG}^{commit}`) !== git("rev-parse", "HEAD")) {
                console.error(`Tag ${TAG} already exists on a different commit.`);
                process.exit(1);
            }
            console.log(`Tag ${TAG} already points at HEAD.`);
        } else {
            git("tag", "-a", TAG, "-m", `Release ${TAG}`);
            console.log(`Tagged ${TAG}`);
        }
        git("push", "--atomic", "origin", "HEAD", `refs/tags/${TAG}`);
        console.log(`Pushed ${TAG}`);
        break;
    }

    default:
        console.error(
            [
                "Usage: node tools/release.mjs <version|check|notes|tag|push>",
                "",
                "  version  Print the SDK version",
                "  check    Validate the version format",
                "  notes    Print changelogs/<tag>.md, or commits since the last tag",
                "  tag      Create annotated tag for the current version",
                "  push     Tag (if needed) and atomically push main + tag, triggering the release workflow",
                "",
                "  push --no-fetch  Skip checking that local main is up to date",
            ].join("\n"),
        );
        process.exit(1);
}
