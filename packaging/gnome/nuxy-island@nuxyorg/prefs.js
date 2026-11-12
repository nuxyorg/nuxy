// cspell:words prefs
import Adw from 'gi://Adw'
import Gtk from 'gi://Gtk'
import Gio from 'gi://Gio'

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js'

const BOXES = ['left', 'center', 'right']
const BOX_LABELS = ['Left', 'Center', 'Right']

export default class NuxyIslandPreferences extends ExtensionPreferences {
  fillPreferencesWindow(window) {
    const settings = this.getSettings()
    const page = new Adw.PreferencesPage()
    const group = new Adw.PreferencesGroup({
      title: 'Placement',
      description: 'The island grows out of the dot, away from the panel edge.',
    })

    const box = new Adw.ComboRow({
      title: 'Panel section',
      model: Gtk.StringList.new(BOX_LABELS),
      selected: Math.max(0, BOXES.indexOf(settings.get_string('panel-box'))),
    })
    box.connect('notify::selected', () => settings.set_string('panel-box', BOXES[box.selected]))
    group.add(box)

    const position = Adw.SpinRow.new_with_range(-1, 50, 1)
    position.title = 'Position in section'
    position.subtitle = '0 = first, -1 = last'
    settings.bind('panel-position', position, 'value', Gio.SettingsBindFlags.DEFAULT)
    group.add(position)

    const radius = Adw.SpinRow.new_with_range(0, 4, 1)
    radius.title = 'Dot corner radius'
    radius.subtitle = '0 = square (matches square themes), 4 = round'
    settings.bind('dot-radius', radius, 'value', Gio.SettingsBindFlags.DEFAULT)
    group.add(radius)

    page.add(group)
    window.add(page)
  }
}
