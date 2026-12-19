/* The systems this site can run. To add one, add an entry here and a folder
   under systems/<id>/ (see README.md, "Adding a system").

   Each entry is small and always loaded: the home page uses it to list the
   systems and to work out which one some dropped files are for. The system's
   own code (styles and scripts) is only loaded when someone opens it.

   id       the first part of the address: emulator.sh/<id>/<hash>
   name     shown to people
   about    one or two sentences for the home page
   accepts  what to drop, in words
   links    buttons on the home page
   detect   given the dropped files [{path, bytes}], a score: 0 means "not mine",
            higher means a better match. The highest score wins.
   styles, scripts
            loaded in order when the system opens. The last script must call
            Emu.defineSystem(id, { prepare, canonical, mount }). */
(function () {
  'use strict';
  const Emu = window.Emu = window.Emu || {};

  Emu.systems = [
    {
      id: 'qbasic',
      name: 'QBasic 1.1',
      about: 'MS-DOS QBasic, with graphics, sound and files. Drop .BAS files or a .zip, or type a program.',
      accepts: '.BAS files, a folder of them, or a .zip',
      links: [
        { path: '/qbasic', label: 'Open QBasic' },
        { path: '/qbasic/new', label: 'Write a program' }
      ],
      detect(files) {
        let n = 0;
        for (const f of files) if (/\.(bas|qb)$/i.test(f.path)) n++;
        return n;
      },
      styles: ['/systems/qbasic/qbasic.css'],
      scripts: [
        '/systems/qbasic/engine/fonts.js',
        '/systems/qbasic/engine/screen.js',
        '/systems/qbasic/engine/sound.js',
        '/systems/qbasic/engine/qbasic.js',
        '/systems/qbasic/package.js',
        '/systems/qbasic/samples.js',
        '/systems/qbasic/view.js'
      ]
    },
    {
      id: 'dbase',
      name: 'dBase III Plus',
      about: 'dBase III Plus programs with their tables: forms, menus, indexes and reports. Drop .PRG and .DBF files, a folder or a .zip.',
      accepts: '.PRG programs with their .DBF tables, a folder of them, or a .zip',
      links: [
        { path: '/dbase', label: 'Open dBase' }
      ],
      // programs count most; tables alone are a weak hint
      detect(files) {
        let n = 0;
        for (const f of files) {
          if (/\.(prg|prc)$/i.test(f.path)) n += 2;
          else if (/\.dbf$/i.test(f.path)) n += 1;
        }
        return n;
      },
      styles: ['/systems/dbase/dbase.css'],
      // the screen is QBasic's VGA text screen, so its font and screen code load first
      scripts: [
        '/systems/qbasic/engine/fonts.js',
        '/systems/qbasic/engine/screen.js',
        '/systems/dbase/engine/values.js',
        '/systems/dbase/engine/expr.js',
        '/systems/dbase/engine/dbf.js',
        '/systems/dbase/engine/screen.js',
        '/systems/dbase/engine/program.js',
        '/systems/dbase/engine/dbase.js',
        '/systems/dbase/engine/input.js',
        '/systems/dbase/package.js',
        '/systems/dbase/samples.js',
        '/systems/dbase/view.js'
      ]
    }
  ];

  Emu.findSystem = id => Emu.systems.find(s => s.id === id) || null;

  // the best system for some files, or null if none of them claims the files
  Emu.detectSystem = files => {
    let best = null, bestScore = 0;
    for (const s of Emu.systems) {
      const score = s.detect(files);
      if (score > bestScore) { best = s; bestScore = score; }
    }
    return best;
  };
})();
