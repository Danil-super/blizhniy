import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const baseUrl = process.env.BASE_URL;
assert.ok(baseUrl, "BASE_URL is required");

const browser = await chromium.launch();
try {
  const artifactDir = "artifacts/category-heroes/instrumenty";
  await mkdir(artifactDir, { recursive: true });

  const mobileAssetPath = "/images/categories/tools-category-hero-mobile-960-v1.avif";
  const highDensityAssetPath = "/images/categories/tools-category-hero-mobile-1362-v1.avif";
  const mobileFallbackPath = "/images/categories/tools-category-hero-clean-v3.webp";
  const desktopAssetPath = "/images/categories/tools-category-hero-desktop-v1.webp";
  for (const [assetPath, minimumBytes] of [[mobileFallbackPath, 250_000], [desktopAssetPath, 100_000]]) {
    const assetResponse = await fetch(new URL(assetPath, baseUrl));
    assert.equal(assetResponse.status, 200, `${assetPath}: asset must load`);
    assert.ok((assetResponse.headers.get("content-type") ?? "").startsWith("image/"), `${assetPath}: asset must be an image`);
    const asset = new Uint8Array(await assetResponse.arrayBuffer());
    assert.ok(asset.length > minimumBytes, `${assetPath}: sharp source image must be deployed`);
  }

  for (const [assetPath, maximumBytes] of [[mobileAssetPath, 60_000], [highDensityAssetPath, 90_000]]) {
    const response = await fetch(new URL(assetPath, baseUrl));
    assert.equal(response.status, 200);
    assert.equal((response.headers.get("content-type") ?? "").split(";")[0], "image/avif");
    const bytes = (await response.arrayBuffer()).byteLength;
    assert.ok(bytes > 0 && bytes <= maximumBytes, `${assetPath}: mobile image fits its transfer budget`);
  }

  const viewports = [320, 360, 390, 430, 639, 640, 768, 1024, 1440].map(width => ({ width, deviceScaleFactor: 1 }));
  viewports.push({ width: 390, deviceScaleFactor: 2 }, { width: 390, deviceScaleFactor: 3 });
  for (const { width, deviceScaleFactor } of viewports) {
    const page = await browser.newPage({ viewport: { width, height: 1200 }, deviceScaleFactor });
    try {
      const response = await page.goto(new URL("/katalog/instrumenty", baseUrl).href, { waitUntil: "networkidle" });
      assert.equal(response.status(), 200);
      const hero = page.locator('[data-category-theme="instrumenty"]');
      await hero.waitFor();
      const photo = hero.locator("picture img");
      await photo.waitFor();
      await photo.evaluate((image) => image.decode());

      const layout = await hero.evaluate((section) => {
        const image = section.querySelector("picture img");
        const imageStyle = getComputedStyle(image);
        const imageRect = image.getBoundingClientRect();
        const frame = section.getBoundingClientRect();
        const title = section.querySelector("h1");
        const description = section.querySelector("p");
        const actions = [...section.querySelectorAll("a")];
        const copy = title.parentElement;
        const titleRect = title.getBoundingClientRect();
        const descriptionRect = description.getBoundingClientRect();
        const actionRects = actions.map((action) => action.getBoundingClientRect());
        return {
          photoSrc: image.currentSrc,
          fallbackSrc: image.getAttribute("src"),
          decoded: image.naturalWidth > 0 && image.naturalHeight > 0,
          photoFit: imageStyle.objectFit,
          photoFilter: imageStyle.filter,
          photoOpacity: imageStyle.opacity,
          photoMask: imageStyle.maskImage,
          photoFullBleed:
            Math.abs(imageRect.left - frame.left) <= 2 &&
            Math.abs(imageRect.top - frame.top) <= 2 &&
            Math.abs(imageRect.right - frame.right) <= 2 &&
            Math.abs(imageRect.bottom - frame.bottom) <= 2,
          heroAspectRatio: frame.width / frame.height,
          titleColor: getComputedStyle(title).color,
          descriptionColor: getComputedStyle(description).color,
          copyBackground: getComputedStyle(copy).backgroundColor,
          copyBackdrop: getComputedStyle(copy, "::before").backgroundColor,
          copyBorderWidth: getComputedStyle(copy).borderTopWidth,
          overflow: document.documentElement.scrollWidth > window.innerWidth,
          height: frame.height,
          title: title.textContent,
          titleVisible: titleRect.width > 20 && titleRect.height > 20,
          descriptionVisible: descriptionRect.width > 20 && descriptionRect.height > 20,
          textInside:
            titleRect.left >= frame.left &&
            titleRect.right <= frame.right &&
            titleRect.top >= frame.top &&
            titleRect.bottom <= frame.bottom &&
            descriptionRect.left >= frame.left &&
            descriptionRect.right <= frame.right &&
            descriptionRect.top >= frame.top &&
            descriptionRect.bottom <= frame.bottom,
          actionsInside: actionRects.every((rect) => rect.left >= frame.left && rect.right <= frame.right && rect.top >= frame.top && rect.bottom <= frame.bottom),
          narrowActionsStacked:
            actionRects.length < 2 || actionRects[1].top >= actionRects[0].bottom + 3,
          actionsAtBottom:
            actionRects.length > 0 &&
            frame.bottom - Math.max(...actionRects.map((rect) => rect.bottom)) >= 0 &&
            frame.bottom - Math.max(...actionRects.map((rect) => rect.bottom)) <= 32,
          actionsClickable: actions.every((action) => {
            const rect = action.getBoundingClientRect();
            return action.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
          }),
          actions: actions.map((action) => ({ text: action.textContent.trim(), href: action.getAttribute("href") })),
        };
      });

      await hero.screenshot({ path: `${artifactDir}/${width}-${deviceScaleFactor}x.png` });
      assert.equal(layout.title, "Инструменты", `${width}: category title`);
      const mobileSource = width * deviceScaleFactor > 960 ? highDensityAssetPath : mobileAssetPath;
      const expectedAssetPath = width < 768 ? mobileSource : desktopAssetPath;
      assert.equal(layout.fallbackSrc, mobileFallbackPath);
      assert.equal(layout.decoded, true);
      assert.ok(decodeURIComponent(layout.photoSrc).includes(expectedAssetPath), `${width}: the photo source matches this layout`);
      assert.equal(layout.photoFit, "cover", `${width}: photo fills the hero without blank bands`);
      assert.equal(layout.photoFilter, "none", `${width}: photo stays sharp without filters`);
      assert.equal(layout.photoOpacity, "1", `${width}: photo stays fully opaque`);
      assert.equal(layout.photoMask, "none", `${width}: photo has no fade mask`);
      assert.equal(layout.photoFullBleed, true, `${width}: photo fills the entire hero`);
      if (width < 768) {
        assert.ok(
          Math.abs(layout.heroAspectRatio - 1362 / 1155) < 0.03,
          `${width}: mobile banner preserves the source photo proportion without top or bottom bands`,
        );
      } else {
        assert.ok(
          Math.abs(layout.heroAspectRatio - 8 / 3) < 0.04,
          `${width}: desktop banner keeps the wide source proportion`,
        );
      }
      assert.equal(layout.titleColor, "rgb(255, 255, 255)", `${width}: title uses readable white text`);
      assert.equal(layout.descriptionColor, "rgb(255, 255, 255)", `${width}: description uses readable white text`);
      assert.equal(layout.copyBackground, "rgba(0, 0, 0, 0)", `${width}: copy has no white background card`);
      assert.equal(layout.copyBackdrop, "rgba(0, 0, 0, 0)", `${width}: copy has no separate background panel`);
      assert.equal(layout.copyBorderWidth, "0px", `${width}: copy has no card border`);
      assert.equal(layout.overflow, false, `${width}: no horizontal overflow`);
      assert.equal(layout.titleVisible, true, `${width}: title is visible over the photo`);
      assert.equal(layout.descriptionVisible, true, `${width}: description is visible over the photo`);
      assert.equal(layout.textInside, true, `${width}: text remains inside the banner`);
      assert.equal(layout.actionsInside, true, `${width}: buttons remain inside the banner`);
      if (width <= 374) {
        assert.equal(layout.narrowActionsStacked, true, `${width}: narrow-screen buttons stack inside the banner`);
      }
      assert.equal(layout.actionsAtBottom, true, `${width}: buttons remain at the bottom of the banner`);
      assert.equal(layout.actionsClickable, true, `${width}: buttons remain clickable`);
      assert.ok(layout.actions.some((a) => a.href === "#listings"), `${width}: listings action exists`);
      assert.ok(layout.actions.some((a) => a.href?.includes("/razmestit/obyavlenie?category=instrumenty")), `${width}: create action exists`);
      assert.ok(
        layout.height >= 240 && layout.height <= 660,
        `${width}: hero height remains reasonable, got ${layout.height}px`,
      );
      console.log(`PASS instrumenty ${width}px at ${deviceScaleFactor}x: sharp photo without mobile bands, white overlay copy and bottom actions`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
