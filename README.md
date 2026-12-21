# emulator.sh

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](https://github.com/the-shop/mitnc/blob/main/LICENSE)

Old programs, running unchanged in your browser. Drop the files on the page and they run as they did on the original machine. Or type a program and run it.

The systems are **QBasic 1.1** for MS-DOS and **dBase III Plus**.

It is plain HTML, CSS and JavaScript. There is no build step, no server code and no DOSBox. Each system is a small engine that reads the original files and runs them.

## Addresses

| Address | What it shows |
| --- | --- |
| `/` | The systems, and a place to drop files. The page works out which system they are for. |
| `/qbasic` | QBasic, ready for files to be dropped in |
| `/qbasic/new` | A blank program in the editor |
| `/qbasic/<hash>` | A set of files, named by its fingerprint |
| `/dbase` | dBase III Plus, ready for programs and tables to be dropped in |
| `/dbase/<hash>` | A set of dBase files, named by its fingerprint |

The `<hash>` is a fingerprint of the files a system runs (see `shell/hash.js`). The same files always get the same address, whether they arrive as a zip, a folder or loose files. Changing one byte gives a new address.

**Nothing is stored yet.** Files stay in the browser tab that opened them, and nothing is uploaded. If you open a `/qbasic/<hash>` or `/dbase/<hash>` link anywhere else, it asks for the files. When the same files are dropped, they run at that address again. When storage is added later, the fingerprint becomes the key the files are stored under, and links will work everywhere.

## Run it

```
npm start        # http://localhost:8080
npm test         # engine, fingerprint and loader tests
```

Both need only Node.js 20 or newer; there are no dependencies to install. A local server is needed (opening `index.html` from the folder won't work) because every address loads the same page.

**Online:** the site is static. `vercel.json` sends every address that isn't a real file to `index.html`, and `.vercelignore` leaves tests and tools out of the deployment. Any static host with a similar "single-page app" fallback works.

**Security headers:** `vercel.json` also sets a strict Content Security Policy (only the site's own scripts, styles and font; no framing) and a few other headers. `npm start` sends the same headers, so anything the policy would block shows up locally first. See `SECURITY.md`.

## QBasic

### Load your own programs

Drop any of these on the page, or use **Open a zip or files** / **Open a folder**:

- a `.zip` (zips inside zips work too)
- a folder
- one or more `.BAS` files, plus any data files they read

Programs (`.BAS`) appear in the menu. Every other file goes on a virtual disk, so `OPEN`, `BLOAD`, `CHAIN` and `RUN "file"` find them. A program starts by itself if it is the only one, or if a `.BAT` file runs it with `QBASIC /RUN`. Files saved as UTF-8 are converted back to PC characters, so box-drawing characters look right.

### Try a sample

Nothing to hand? The **Fern sample** button runs a built-in program: a graphical Barnsley fern, drawn dot by dot with `SCREEN 12` and `PSET`. Press a key to stop it.

### Write or change a program

**New program** (or `/qbasic/new`) opens the editor; **Edit** opens the program that is running. Press **F5** or **Ctrl+Enter** to run.

- Tab moves to the next 8-column stop, as in QBasic. Press Esc first to leave the editor with Tab.
- When there's an error, **Edit the line** opens the editor with that line selected.
- Running changed code makes a new package with its own address. The other files in the package (data files, other programs) come along, so edits to a program that uses `CHAIN` still work.
- **Save to your computer** downloads the program as a DOS file (PC characters, CRLF line endings). Dropping that file back in gives the same address.

### What the engine supports

QBasic 1.1, plus the hardware tricks QBasic games used:

- **Language:** `SUB`, `FUNCTION` (with recursion), `DEF FN`, `GOSUB`, `SELECT CASE`, `DO`/`LOOP`, `CONST`, `DIM SHARED`, `SHARED`, `STATIC`, `TYPE` records, fixed-length strings, `DATA`/`READ`/`RESTORE`, `ON ERROR`/`RESUME`, `ON KEY`, `ON TIMER`, `CHAIN`, `RUN`, `PRINT USING`
- **Screen:** modes 0, 1, 2, 7, 8, 9, 11, 12 and 13, `WIDTH` 40/80 and 25/43/50 lines, `LINE`, `CIRCLE`, `PAINT`, `DRAW`, `PSET`, `GET`/`PUT` sprites (also from `DATA`), `PALETTE`, `VIEW`, `WINDOW`, `PMAP`, video pages with `PCOPY`
- **Sound:** `SOUND`, `PLAY` (foreground and background), `BEEP`, and the speaker ports
- **Files:** sequential, random (`FIELD`, `LSET`, `GET #`, `PUT #`) and binary, `BLOAD`/`BSAVE`, `MKI$`/`CVI` and friends
- **Hardware:** `PEEK`/`POKE` on video memory (`&HA000`, `&HB800`) and the BIOS data area, `OUT`/`INP` for the VGA palette and the keyboard port, `WAIT &H3DA` for screen refresh, a keyboard joystick for `STICK`/`STRIG` (arrows, Space, Enter)

Not supported: machine code (`CALL ABSOLUTE`, `CALL INTERRUPT`), multi-line `DEF FN`, and QB64-only commands. A program that uses one stops with a clear message.

### Speed

Old programs use empty `FOR` loops as delays, so their speed depends on the PC. The default, "1990s PC", copies a PC of that time without a maths chip, which made whole-number maths much faster than decimal maths. The Speed menu goes from 25% to as fast as possible.

### Keys the browser keeps

Ctrl+Esc and Alt+F4 belong to the operating system, and laptops often have no numeric keypad. Press **Keys** under the screen for on-screen keys that send them. On touch screens they show from the start.

## dBase III Plus

### Load your programs and tables

Drop a folder, a `.zip` or loose files: `.PRG` programs with the `.DBF` tables, `.NDX` indexes and `.MEM` files they use. Folders are kept, because dBase apps often sit in folders of their own and the same name can turn up in two of them. A program runs with its own folder as the current directory, so `USE`, `DO` and `SET PROCEDURE TO` find files there first and then from the top. A zip inside a folder opens into a folder of its own name.

A program starts by itself when a `CONFIG.DB` at the top says `COMMAND = DO <name>`, when it is the only program no other program runs, or when it is the only program. Otherwise the programs are listed by folder to pick from. dBase's own files (`DBASE.EXE`, `.OVL`, `.MSG`, `HELP.DBS`) and other machine code are left out: they are not needed and cannot run.

**Changes to tables stay in the browser tab.** The Tables panel lists every table a program changed, to download as a `.DBF` file. **Start over** goes back to the files you dropped.

### Try a sample

The **Planets sample** button runs a built-in program with a small table: it opens `PLANETS.DBF` and prints a formatted report of the eight planets, with a count and a column total. It shows what dBase is for \u2014 a table, a loop over records, `PICTURE` formatting and `@ ... SAY`.

### What the engine supports

The dBase III Plus language, read as dBase reads it: `&` macros are expanded when a line runs (also inside strings), and keywords, commands and functions can be cut to their first four letters (`CLEA`, `REPL`, `APPE BLAN`, `SUBS(`).

- **Programs:** `DO ... WITH` (parameters by reference), `PROCEDURE` files, `PARAMETERS`, `PUBLIC`/`PRIVATE` and their release on `RETURN`, `IF`, `DO WHILE`/`LOOP`/`EXIT`, `DO CASE`, `TEXT`, `RETURN TO MASTER`, `CANCEL`, `QUIT`, `SAVE`/`RESTORE` (real `.MEM` files)
- **Screen:** `?`, `??`, `@ ... SAY ... GET ... PICTURE ... RANGE`, `READ`, `@ ... CLEAR TO`, `@ ... TO ... DOUBLE`, `CLEAR`, `SET COLOR` with blinking text, `WAIT`, `ACCEPT`, `INPUT`, `INKEY()`, `READKEY()` with dBase III Plus's codes, and Esc putting every field back
- **Tables:** `USE`, `SELECT` (10 work areas), `GO`, `SKIP`, `LOCATE`/`CONTINUE`, `SEEK`/`FIND`, `INDEX ON`, `SET INDEX`/`ORDER`/`FILTER`/`DELETED`/`EXACT`, `REPLACE`, `APPEND BLANK`/`FROM`, `DELETE`, `RECALL`, `PACK`, `ZAP`, `COUNT`, `SUM`, `AVERAGE`, `COPY [STRUCTURE] TO`, `SORT`, `LIST`, `DISPLAY`, `ERASE`, `RENAME`. Indexes are rebuilt from the key expression in each `.NDX` file.
- **Functions:** all of dBase III Plus's, from `ABS()` to `YEAR()`, with every `SET DATE` format and `SET CENTURY`

An error shows dBase's own message with the line, and offers **Cancel** or **Ignore** (skip the line and carry on), as dBase does. Not supported yet: the dot prompt, `BROWSE`, `EDIT`, `APPEND` and `CREATE` screens, printing, `REPORT FORM`, `SET RELATION` and format files. They stop with a clear message. DOS commands (`RUN`, `!`) and machine code (`LOAD`, `CALL`) are skipped, and the status line says so.

## Adding a system

The shell knows nothing about QBasic; QBasic is one folder under `systems/`. To add another system (say `gwbasic` or `logo`):

1. **Register it** in `shell/systems.js` with its `id` (the first part of the address), `name`, `about`, `accepts`, `links`, a `detect(files)` function that scores dropped files (0 means "not mine"), and the `styles` and `scripts` to load. This entry is always loaded, so keep it small. The system's own code loads only when someone opens it.
2. **Write `systems/<id>/`**. Its last script calls:

   ```js
   Emu.defineSystem('<id>', {
     prepare(read),        // { name, files: [{path, bytes, date}], notes } -> your package, or throw an Error with a plain message
     canonical(pkg),       // your package -> [{ name, bytes }]: exactly what runs, for the fingerprint
     mount(el, shell)      // build your view in el; return { show(state), hide() }
   });
   ```

   `show(state)` receives `{ kind: 'default' }`, `{ kind: 'new' }`, `{ kind: 'package', pkg, hash, note }` or `{ kind: 'missing', hash }`. The `shell` object lets the view set its title (shown in the menu bar's path) and the status line, open the file pickers, go to an address, and `commit(pkg)` a package it made itself (as the QBasic editor does).
3. **Give it its own look** in `systems/<id>/<id>.css`. While your page shows, the shell sets `body[data-view="<id>"]`, so start every rule with that (`npm test` checks this). That way your styles never reach the landing page or other systems. You can restyle the shell's header (`.menubar`), footer (`.statusbar`) and drop overlay (`.drop-message`) there too, as QBasic does.
4. **Add tests** in `systems/<id>/tests/*.test.js`; `npm test` finds them.

Make `canonical` independent of how the files arrived (zip or folder, line endings, letter case if the system ignores it), so the same program always gets the same address.

## Project layout

| Path | What it is |
| --- | --- |
| `index.html` | The one page every address loads |
| `shell/shell.js` | Addresses, the home page, drag and drop, loading systems |
| `shell/files.js` | Reads dropped zips, folders and files (no libraries) |
| `shell/hash.js` | The `<hash>` in addresses |
| `shell/systems.js` | The list of systems |
| `shell/shell.css` | The landing page and the plain header, footer and drop overlay. Systems restyle these on their own pages |
| `shell/vga-font.css` | The VGA 8×16 font as a webfont |
| `systems/qbasic/engine/` | The QBasic engine: `qbasic.js` (lexer, compiler, virtual machine), `screen.js`, `sound.js`, `fonts.js` |
| `systems/qbasic/package.js` | Turns dropped files into a QBasic package, and back into fingerprint files |
| `systems/qbasic/view.js` | The QBasic page: screen, menu, keypad, editor |
| `systems/qbasic/samples.js` | Built-in sample programs (the fern), offered as buttons |
| `systems/qbasic/qbasic.css` | The QBasic page's MS-DOS editor look (blue screen, grey dialogs, `< buttons >`, status line), scoped to its own pages |
| `systems/qbasic/tests/` | Engine and package tests, with programs whose output is checked against real QBasic |
| `systems/dbase/engine/` | The dBase engine: `values.js` (numbers, dates, PICTURE), `expr.js` (expressions and functions), `dbf.js` (tables), `program.js` (loading programs), `dbase.js` (the machine and its commands), `input.js` (READ, WAIT and the keyboard), `screen.js` (QBasic's text screen with blinking) |
| `systems/dbase/package.js` | Turns dropped files into a dBase package, and back into fingerprint files |
| `systems/dbase/view.js` | The dBase page: screen, status bar, programs by folder, tables to download, error box |
| `systems/dbase/samples.js` | Built-in sample programs (the Planets database) with any data they need, offered as buttons |
| `systems/dbase/dbase.css` | The dBase III Plus look (black screen, reverse-video bars), scoped to its own pages |
| `systems/dbase/tests/` | Expression, table, machine, input and package tests |
| `tests/` | The test runner and the shell's tests |
| `tools/serve.js` | The local server for `npm start` |
| `vercel.json` | Hosting: every address goes to `index.html`, plus the security headers |
| `.github/` | CI (`npm test` on every pull request), a check of the workflows themselves (zizmor), and weekly Dependabot updates for the actions |
| `SECURITY.md` | How to report a problem, and what the site does and doesn't touch |

## Credits

- Fonts: "Oldschool PC Font Pack" by VileR (int10h.org), CC BY-SA 4.0, taken from the PC Face project (github.com/susam/pcface). Any copy of this project must keep this credit.
