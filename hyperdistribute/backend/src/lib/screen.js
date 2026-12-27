// backend/src/lib/screen.js

const blessed = require('blessed');
const contrib = require('blessed-contrib');
const { EventEmitter } = require('events');

class MainScreen extends EventEmitter {
  constructor() {
    super();
    this.screen = null;
    this.drivePanel = null;
    this.logPanel = null;
    this.inputPanel = null;
    this.driveData = [];
  }

  render() {
    // The screen and its widgets are built once. Creating a new blessed screen
    // for every redraw stacked the screens on top of each other and piled up
    // stdin listeners, so a key press could trigger the exit more than once.
    if (!this.screen) {
      this._createScreen();
    }

    this.screen.render();
  }

  _createScreen() {
    this.screen = blessed.screen({
      smartCSR: true,
      title: 'HyperDistribute P2P',
      fullUnicode: true,
    });

    // Use contrib grid for layout
    this.grid = new contrib.grid({ rows: 128, cols: 128, screen: this.screen });

    // Channel table (contrib.table)
    this.drivePanel = this.grid.set(0, 0, 64, 96, contrib.table, {
      label: 'Channels',
      fg: 'white',
      selectedFg: 'white',
      selectedBg: 'lightblue',
      interactive: false,
      keys: true,
      border: { type: 'line', fg: 'cyan' },
      columnSpacing: 1,
      columnWidth: [16, 8, 10, 10, 8, 8, 64],
    });

    // Log panel
    this.logPanel = this.grid.set(64, 0, 63, 128, contrib.log, {
      label: 'Logs',
      fg: 'white',
      selectedFg: 'green',
      mouse: true,
      alwaysScroll: true,
      scrollable: true,
      border: { type: 'line', fg: 'green' },
    });

    // Command input
    this.inputPanel = blessed.textbox({
      bottom: 0,
      left: 0,
      height: 1,
      width: '100%',
      keys: true,
      mouse: false,
      inputOnFocus: true,
      style: {
        fg: 'white',
        bg: 'blue',
      },
    });

    this.screen.append(this.drivePanel);
    this.screen.append(this.logPanel);
    this.screen.append(this.inputPanel);

    this.inputPanel.key('enter', () => {
      const value = this.inputPanel.getValue();
      this.inputPanel.clearValue();
      if (value.trim()) {
        this.emit('command', value.trim());
      }
      this.render();
    });

    this.screen.key('q', () => {
      this.emit('command', 'exit');
    });

    this.screen.key('C-c', () => {
      this.emit('command', 'exit');
    });

    this.screen.render();
  }

  log(text) {
    const ts = new Date().toLocaleTimeString();
    this.logPanel.log(`${ts} ${text}`);
    this.screen.render();
  }

  updateDriveStatus(data) {
    this.driveData = data;
    const rows = data.map((ch) => [
      ch.name || '',
      ch.role || '',
      ch.status || '',
      ch.size ? `${(ch.size / 1024 / 1024).toFixed(2)}MB` : '0',
      ch.version || 0,
      ch.peers || 0,
      ch.time ? `${ch.time}m` : '0',
    ]);
    this.drivePanel.setData({
      headers: ['Name', 'Role', 'Status', 'Size', 'Ver', 'Peers', 'Time'],
      data: rows,
    });
    this.screen.render();
  }

  question(msg, callback) {
    const questionBox = blessed.question({
      parent: this.screen,
      border: 'line',
      left: 'center',
      top: 'center',
      width: '60%',
      height: 7,
      label: ' Confirm ',
      style: { border: { fg: 'red' } },
    });
    questionBox.ask(msg, callback);
  }
}

module.exports = { MainScreen };
