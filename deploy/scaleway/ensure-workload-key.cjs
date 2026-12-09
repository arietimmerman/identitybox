// Runs as root during deployment. Extend old secrets without rotating existing keys.
const {
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
} = require("node:fs");
const { generateKeyPairSync, createPrivateKey } = require("node:crypto");
const path = process.argv[2];
if (!path) throw new Error("A persistent secrets file is required");
const secrets = JSON.parse(readFileSync(path, "utf8"));
if (secrets.workload_signing_key) {
  const key = createPrivateKey(
    Buffer.from(secrets.workload_signing_key, "base64"),
  );
  if (
    key.asymmetricKeyType !== "rsa" ||
    key.asymmetricKeyDetails.modulusLength < 2048
  )
    throw new Error("Invalid persistent workload signing key");
  process.stdout.write("unchanged\n");
} else {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  secrets.workload_signing_key = Buffer.from(
    privateKey.export({ type: "pkcs8", format: "pem" }),
  ).toString("base64");
  const temporary = `${path}.workload-${process.pid}`;
  try {
    writeFileSync(temporary, JSON.stringify(secrets), {
      mode: 0o600,
      flag: "wx",
    });
    renameSync(temporary, path);
  } finally {
    try {
      unlinkSync(temporary);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  process.stdout.write("created\n");
}
