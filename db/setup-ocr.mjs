// Copy the PDF and OCR runtime files out of node_modules into public/ocr/vendor.
//
// They are copied rather than bundled because the OCR module resolves its own
// asset paths against import.meta.url, so the browser has to fetch them as plain
// files. Keeping them out of source control keeps the repository small; this
// script rebuilds the folder from whatever is installed.
//
//   node db/setup-ocr.mjs          copy the files
//   node db/setup-ocr.mjs --check  report what is missing, change nothing
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");
const vendor = path.join(root, "public", "ocr", "vendor");
const check = process.argv.includes("--check");

const from = {
  "pdfjs-dist/build/pdf.mjs": "pdf.mjs",
  "pdfjs-dist/build/pdf.worker.mjs": "pdf.worker.mjs",
  "pdfjs-dist/standard_fonts": "standard_fonts",
  "pdfjs-dist/wasm": "pdfwasm",
  "tesseract.js/dist/tesseract.esm.min.js": "tesseract.esm.min.js",
  "tesseract.js/dist/worker.min.js": "worker.min.js",
};

const TRAINEDDATA = "https://tessdata.projectnaptha.com/4.0.0/eng.traineddata.gz";
const trainedPath = path.join(vendor, "eng.traineddata.gz");

// tesseract-core ships every build variant; the OCR module only ever asks for
// the LSTM ones, so copying a named list keeps the folder at a third of the size
const CORE_FILES = [
  "LICENSE",
  "tesseract-core-lstm.js",
  "tesseract-core-lstm.wasm",
  "tesseract-core-lstm.wasm.js",
  "tesseract-core-simd-lstm.js",
  "tesseract-core-simd-lstm.wasm",
  "tesseract-core-simd-lstm.wasm.js",
  "tesseract-core-relaxedsimd-lstm.js",
  "tesseract-core-relaxedsimd-lstm.wasm",
  "tesseract-core-relaxedsimd-lstm.wasm.js",
];

function copyCore() {
  const src = path.join(root, "node_modules", "tesseract.js-core");
  const dest = path.join(vendor, "tesseract-core");
  if (!fs.existsSync(src)) return { name: "tesseract-core", missing: true };
  fs.mkdirSync(dest, { recursive: true });
  let bytes = 0;
  for (const file of CORE_FILES) {
    const from = path.join(src, file);
    if (!fs.existsSync(from)) continue;
    fs.copyFileSync(from, path.join(dest, file));
    bytes += fs.statSync(from).size;
  }
  return { name: "tesseract-core", bytes };
}

function copyEntry(rel, name) {
  const src = path.join(root, "node_modules", rel);
  const dest = path.join(vendor, name);
  if (!fs.existsSync(src)) return { name, missing: true };

  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    let bytes = 0;
    for (const entry of fs.readdirSync(src)) {
      const child = path.join(src, entry);
      if (!fs.statSync(child).isFile()) continue;
      fs.copyFileSync(child, path.join(dest, entry));
      bytes += fs.statSync(child).size;
    }
    return { name, bytes };
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  return { name, bytes: stat.size };
}

if (check) {
  const problems = [];
  for (const [rel, name] of Object.entries(from)) {
    if (!fs.existsSync(path.join(vendor, name))) problems.push(`missing vendor/${name} (from node_modules/${rel})`);
  }
  if (!fs.existsSync(trainedPath)) problems.push("missing vendor/eng.traineddata.gz");
  if (problems.length) {
    console.log("The OCR assets are incomplete. Run: node db/setup-ocr.mjs");
    problems.forEach((p) => console.log("  " + p));
    process.exit(1);
  }
  console.log("OCR assets look complete.");
  process.exit(0);
}

fs.mkdirSync(vendor, { recursive: true });
let total = 0;
for (const [rel, name] of Object.entries(from)) {
  const out = copyEntry(rel, name);
  if (out.missing) {
    console.log(`skip   ${name} (node_modules/${rel} not installed)`);
    continue;
  }
  total += out.bytes;
  console.log(`copied ${name} (${(out.bytes / 1048576).toFixed(2)} MB)`);
}

const core = copyCore();
if (core.missing) {
  console.log("skip   tesseract-core (node_modules/tesseract.js-core not installed)");
} else {
  total += core.bytes;
  console.log(`copied tesseract-core (${(core.bytes / 1048576).toFixed(2)} MB)`);
}

// The language file is not in any npm package, so it is fetched once and kept.
if (!fs.existsSync(trainedPath)) {
  console.log("downloading eng.traineddata.gz (about 10 MB, once)…");
  const res = await fetch(TRAINEDDATA);
  if (!res.ok) {
    console.error(`Could not download the English training data (HTTP ${res.status}).`);
    console.error("The PDF import will still read text PDFs; only photographed pages need it.");
    process.exit(1);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(trainedPath, buffer);
  total += buffer.length;
  console.log(`copied eng.traineddata.gz (${(buffer.length / 1048576).toFixed(2)} MB)`);
} else {
  console.log("kept   eng.traineddata.gz (already present)");
}

console.log(`\npublic/ocr/vendor is ready, ${(total / 1048576).toFixed(1)} MB.`);
