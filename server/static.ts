import express, { type Express } from "express";
import fs from "fs";
import path from "path";

export function serveStatic(app: Express) {
  const distPath = path.resolve(__dirname, "public");
  if (!fs.existsSync(distPath)) {
    throw new Error(
      `Could not find the build directory: ${distPath}, make sure to build the client first`,
    );
  }

  // Hashed assets (JS/CSS/images) can be cached for good — filenames change on rebuild
  app.use("/assets", express.static(path.join(distPath, "assets"), { index: false, immutable: true, maxAge: "1y" }));
  app.use(express.static(distPath, { index: false }));

  // Always serve index.html with no-cache so browsers pick up the new JS bundle after a redeploy
  app.use("/{*path}", (_req, res) => {
    res.set("Cache-Control", "no-cache, no-store, must-revalidate");
    res.set("Pragma", "no-cache");
    res.set("Expires", "0");
    res.sendFile(path.resolve(distPath, "index.html"));
  });
}
