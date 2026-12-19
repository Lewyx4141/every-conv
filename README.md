# every-conv

Minden-fájl konverter böngészőben (3D, kép, hang, videó, dokumentum, adat, archívum, Minecraft…). Minden a telefonodon/gépeden fut, semmi nem kerül feltöltésre.

Link (GitHub Pages): https://lewyx4141.github.io/every-conv/

## Telepítés telefonról (GitHub Pages)

1. Nyisd meg a github.com-ot böngészőben (Lewyx4141 fiók), jelentkezz be.
2. Jobb felül **+ → New repository**. Név: `every-conv`, **Public**, az „Add a README file" NE legyen bepipálva. **Create repository**.
3. A repóban: **Add file → Upload files**.
4. Töltsd fel a zip KICSOMAGOLT tartalmát: `index.html`, `style.css`, `sw.js`, `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`, `.nojekyll`, `README.md` és a **js** mappa (benne a 14 .js fájllal). A `js` mappa legyen mappaként a repóban (`js/app.js` stb.). Ha a telefon nem enged mappát feltölteni: **Add file → Create new file**, a név mezőbe írd be `js/app.js` (a `/` létrehozza a mappát), majd másold bele a tartalmat; vagy használj gépet/Desktop módot.
5. **Commit changes**.
6. **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main`, mappa `/ (root)` → Save**.
7. 1–2 perc múlva kész: **https://lewyx4141.github.io/every-conv/**

Telefonon a böngésző menüjéből „Hozzáadás a kezdőképernyőhöz" – appként is megy.

## Megjegyzések
- Videó/hang konvertálásnál az első használatkor ~30 MB-ot tölt le (ffmpeg), utána gyorsítótárból megy.
- .blend, .max, .c4d, .dwg stb. zárt formátumok nem támogatottak: exportáld GLB/OBJ-ba.
- Prisma 3D és .3ma **írása kísérleti**; olvasásuk jól tesztelt.
