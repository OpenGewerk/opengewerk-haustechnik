import type { CalendarProduct } from '@opengewerk/platform-domain'

/**
 * The own calendar of a person (#659, section 6 of the concept): the rounds
 * and work orders given to them and their tasks with a due day, as a calendar
 * their own calendar subscribes to. Read only; the application stays the
 * source. The file is the building block of the foundation (`calendarFileOf`).
 *
 * An event names its kind, its place and its title, and nothing more: no
 * answers, no other person.
 */

/** The application as the maker of its calendars. The domain behind every identity stays this. */
export const haustechnikCalendar: CalendarProduct = {
  prodId: '-//OpenGewerk Haustechnik//Termine//DE',
  uidDomain: 'opengewerk-haustechnik',
}

/** How far back the calendar reaches: what is open or begun and due from that day on. */
export const calendarDaysBack = 90

/** How long an ended address stays, answering with an empty calendar, before it goes. */
export const endedCalendarDays = 90

/** What the section under "Konto" says. */
export const calendarWords = {
  title: 'Kalender',
  lead: 'Ihre zugeteilten Rundgänge und Aufträge und Ihre Aufgaben mit Fälligkeit, als Abo für Ihren Kalender. Nur lesend: geändert wird hier in der Anwendung, der Kalender holt es beim nächsten Abruf.',
  hint: 'Wer die Adresse kennt, sieht diese Termine. Eine neue Adresse macht die alte ungültig; endet Ihr Zugang, endet auch das Abo. Ein Termin nennt Art, Ort und Titel, keine Antworten und keine anderen Personen.',
  once: 'Die Adresse steht nur jetzt hier. Tragen Sie sie in Ihrem Kalender als Abo ein; die Instanz behält von ihr nur eine Prüfsumme.',
  renewed:
    'Die neue Adresse gilt ab jetzt; die bisherige liefert nichts mehr. Tragen Sie die neue in Ihrem Kalender ein.',
  gone: 'Die Adresse steht nicht mehr hier. Ist sie verloren gegangen oder bei jemand anderem, erzeugen Sie eine neue: die alte liefert dann nichts mehr.',
  offline: 'Zum Einrichten braucht es Netz.',
  renewTitle: 'Neue Adresse erzeugen?',
  renew:
    'Die bisherige Adresse liefert sofort nichts mehr. Ein Kalender, der sie abonniert hat, bekommt keine Termine mehr, bis Sie dort die neue eintragen.',
  endTitle: 'Abo beenden?',
  end: 'Die Adresse liefert sofort nichts mehr. Ein Kalender, der sie abonniert hat, leert sich beim nächsten Abruf.',
  madeFailed: 'Die Adresse ließ sich nicht erzeugen. Ist der Server erreichbar?',
  endFailed: 'Das Abo ließ sich nicht beenden. Ist der Server erreichbar?',
  unknown:
    'Ob Sie schon ein Abo haben, ließ sich gerade nicht lesen. Laden Sie die Seite neu, bevor Sie eine Adresse erzeugen.',
} as const
