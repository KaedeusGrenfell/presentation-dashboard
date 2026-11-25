/*
 * Application menu. 0.5.4 used Electron's default menu. This template keeps
 * the same top-level menus through the same roles (fileMenu, editMenu,
 * viewMenu, windowMenu, plus appMenu on macOS) and replaces only the Help
 * submenu, which was Electron's single "Learn More" item.
 */
'use strict';
const { REPO_URL, README_URL, ISSUES_URL, openAllowedExternal } = require('./links.js');
function buildMenuTemplate({ app, shell, dialog, platform, showHelp }) {
  const isMac = (platform || process.platform) === 'darwin';
  const link = (label, url) => ({ label, click: () => openAllowedExternal(shell, url) });
  const about = () =>
    dialog.showMessageBox({
      type: 'info',
      title: 'About Presentation Dashboard',
      message: 'Presentation Dashboard',
      detail:
        `Version ${app.getVersion()}\n` +
        'MIT licence. Copyright 2026 David Earp.\n\n' +
        'Independent project. Not affiliated with, endorsed by or sponsored by ' +
        'Bitfocus, Microsoft, Figure 53, Imimot, Millumin or Neodarque. Product ' +
        'names are trademarks of their respective owners and are used only to ' +
        'describe compatibility.',
      buttons: ['OK']
    });
  const template = [];
  if (isMac) template.push({ role: 'appMenu' });
  template.push(
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: 'Quick Start Guide', click: () => showHelp() },
        { type: 'separator' },
        link('Open README on GitHub', README_URL),
        link('Project Repository on GitHub', REPO_URL),
        link('Report an Issue', ISSUES_URL),
        { type: 'separator' },
        { label: 'About', click: about }
      ]
    }
  );
  return template;
}
module.exports = { buildMenuTemplate };
