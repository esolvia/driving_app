// Uses the managed GitHub connector; never reads or persists GitHub credentials.
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { ReplitConnectors } from "@replit/connectors-sdk";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "generated-artifacts/github-export");
const stage = path.join(out, "repository");
const repo = "/repos/esolvia/driving_app";
const connector = new ReplitConnectors();
const statePath = path.join(out, "upload-state.json");
let state;
try { state = JSON.parse(await fs.readFile(statePath, "utf8")); }
catch { state = { blobs: {}, tree: null, commit: null }; }
const save = () => fs.writeFile(statePath, JSON.stringify(state));
let lastWrite = 0;
async function api(endpoint, method = "GET", body) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (method !== "GET") {
      const delay = Math.max(0, lastWrite + 1000 - Date.now());
      if (delay) await new Promise(r => setTimeout(r, delay));
      lastWrite = Date.now();
    }
    let response;
    try {
      response = await connector.proxy("github", repo + endpoint, {
        method, body, headers: { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      });
    } catch {
      if (attempt === 4) throw Error(`GitHub transport failed: ${method} ${endpoint}`);
      await new Promise(r => setTimeout(r, 5000 * (attempt + 1)));
      continue;
    }
    const text = await response.text();
    let json;
    try { json = JSON.parse(text); } catch { json = {}; }
    if (response.ok) return json;
    if ([429, 502, 503, 504].includes(response.status) || (response.status === 403 && /rate limit|abuse/i.test(json.message || ""))) {
      await new Promise(r => setTimeout(r, Math.min(120000, 15000 * (attempt + 1))));
      continue;
    }
    throw Error(`GitHub ${response.status} ${method} ${endpoint}: ${String(json.message || response.statusText).slice(0, 180)}`);
  }
  throw Error(`GitHub retries exhausted: ${method} ${endpoint}`);
}
const metadata = await api("");
if (metadata.full_name.toLowerCase() !== "esolvia/driving_app" || !metadata.private || !metadata.permissions?.push) {
  throw Error("Destination safety check failed: repository must be private and writable");
}
async function walk(dir) {
  const files = [];
  for (const e of (await fs.readdir(dir, { withFileTypes: true })).sort((a,b)=>a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...await walk(p));
    else if (e.isFile()) files.push(p);
  }
  return files;
}
const files = await walk(stage);
const entries = [];
let blobCount = 0;
let batched = [], batchedBytes = 0, baseTree;
async function flush() {
  if (!batched.length) return;
  const tree = await api("/git/trees", "POST", { ...(baseTree ? { base_tree: baseTree } : {}), tree: batched });
  baseTree = tree.sha;
  batched = [];
  batchedBytes = 0;
  console.log(`Tree batch written; files processed ${entries.length}/${files.length}`);
}
for (const p of files) {
  const relative = path.relative(stage, p).split(path.sep).join("/");
  const data = await fs.readFile(p);
  const gitSha = crypto.createHash("sha1").update(`blob ${data.length}\0`).update(data).digest("hex");
  const stat = await fs.stat(p);
  const entry = { path: relative, mode: (stat.mode & 0o111) ? "100755" : "100644", type: "blob" };
  const text = data.toString("utf8");
  const isText = !data.includes(0) && Buffer.from(text).equals(data) && data.length < 650000;
  if (isText) {
    entry.content = text;
  } else {
    if (data.length > 40 * 1024 * 1024) throw Error(`File must be split before upload: ${relative}`);
    if (!state.blobs[gitSha]) {
      const blob = await api("/git/blobs", "POST", { content: data.toString("base64"), encoding: "base64" });
      if (blob.sha !== gitSha) throw Error(`GitHub blob checksum mismatch: ${relative}`);
      state.blobs[gitSha] = true;
      await save();
      blobCount++;
      if (blobCount % 10 === 0) console.log(`Uploaded ${blobCount} new binary blobs; ${relative}`);
    }
    entry.sha = gitSha;
  }
  entries.push({ path: relative, sha: gitSha, bytes: data.length });
  batched.push(entry);
  batchedBytes += (isText ? data.length : 50) + relative.length + 100;
  if (batchedBytes > 1500000 || batched.length >= 150) await flush();
}
await flush();
state.tree = baseTree;
await save();
const commit = await api("/git/commits", "POST", {
  message: "Replace repository with credential-filtered Shotgun Navigator recovery export",
  tree: baseTree, parents: [],
});
state.commit = commit.sha;
await save();
// Exact replacement: no base tree from the old destination and no old parents.
await api("/git/refs/heads/" + encodeURIComponent(metadata.default_branch), "PATCH", { sha: commit.sha, force: true });
const ref = await api("/git/ref/heads/" + encodeURIComponent(metadata.default_branch));
if (ref.object.sha !== commit.sha) throw Error("Final branch verification failed");
const remoteTree = await api("/git/trees/" + baseTree + "?recursive=1");
if (remoteTree.truncated) throw Error("Remote verification tree was truncated");
const remote = new Map(remoteTree.tree.filter(e => e.type === "blob").map(e => [e.path,e.sha]));
for (const e of entries) if (remote.get(e.path) !== e.sha) throw Error(`Remote checksum missing or mismatched: ${e.path}`);
if (remote.size !== entries.length) throw Error("Remote file-count mismatch");
const result = { repository: metadata.html_url, private: true, branch: metadata.default_branch, commit: commit.sha,
  files: entries.length, bytes: entries.reduce((n,e)=>n+e.bytes,0), verified: true };
await fs.writeFile(path.join(out, "verified-result.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
