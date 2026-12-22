# Tablet-Test: Tablet UI auf Android (Chrome)

Ziel: die Tablet-Oberfläche am echten Android-Tablet (ca. 10-11", Chrome) gegen die echte Maschine prüfen. Die Maschine muss sicher
sein (Fräser/Spindel ab oder Werkstück frei, Not-Aus in Reichweite). Alle Jog-Tests zuerst mit kleiner Distanz und niedrigem Vorschub.

## Vorbereitung

1. Server auf dem Mac starten (`yarn start-server-dev`, Port 8000). Tablet und Mac im selben WLAN.
2. IP des Macs: `ipconfig getifaddr en0`.
3. Am Tablet in Chrome öffnen: `http://<mac-ip>:8000/?ui=tablet` und anmelden.
4. Als App (siehe unten, hängt von HTTP/HTTPS ab). Start danach über das Icon.
5. Seriellen Port verbinden (Verbinden-Dialog), Alarm ggf. mit Entsperren löschen.
6. Tablet-Einstellungen: Automatische Drehung an; Bildschirm-Timeout auf kurz (z. B. 30 s) für die Wake-Lock-Tests.

### Installation: HTTP vs. HTTPS

Chrome bietet eine echte Installation ("App installieren", eigenes Fenster, Service Worker, Offline-Seite) **nur über HTTPS oder
`localhost`**. Über reines `http://<mac-ip>:8000` im LAN gibt es nur Menü (drei Punkte) > "Zum Startbildschirm hinzufügen" als
**Verknüpfung**: sie öffnet die Seite in Chrome (mit Adressleiste), ohne Service Worker und ohne Offline-Seite. Für den Jog-Betrieb
reicht das; Standalone-Fenster und Offline-Hinweis lassen sich nur mit HTTPS prüfen.

Optionen für HTTPS im LAN (nichts davon ist im Projekt konfiguriert):
- **Reverse Proxy mit Zertifikat** vor dem Server, z. B. Nginx Proxy Manager oder Traefik zu Hause (eigene Domain mit
  Let's-Encrypt-DNS-Challenge oder lokal vertrauenswürdige CA); WebSocket-Weiterleitung für Socket.IO aktivieren.
- **Nur zum Testen**: in Chrome am Tablet `chrome://flags/#unsafely-treat-insecure-origin-as-secure` öffnen, `http://<mac-ip>:8000`
  eintragen, auf "Enabled" stellen und Chrome neu starten. Danach verhält sich die Origin wie sicher (Service Worker, Installation).

## Checkliste

Jeder Punkt: Aktion, dann **Erwartung**. Abweichungen mit Uhrzeit und Screenshot notieren.

### Jog (sicherheitsrelevant)
- [ ] Taste X+ gedrückt halten (Distanz klein): **Maschine fährt, solange der Finger auf der Taste liegt; beim Loslassen stoppt sie sofort (< 0,5 s).**
- [ ] Gedrückt halten, Finger leicht auf der Taste bewegen: **Die Fahrt läuft weiter (Chrome bricht die Berührung nicht ab, Seite scrollt nicht).**
- [ ] Gedrückt halten, Finger **außerhalb der Taste** wegziehen und dort loslassen: **Stopp spätestens beim Loslassen; die Fahrt endet nie "hängend".**
- [ ] Taste halten und mit zweitem Finger tippen/wischen: **Zweiter Finger beeinflusst die Fahrt nicht; Loslassen des ersten stoppt.**
- [ ] Taste halten, Home-Taste/Übersicht (App-Wechsel): **Maschine stoppt innerhalb ca. 0,5 s.**
- [ ] Taste halten, Bildschirm ausschalten (Ein-/Aus-Taste): **Maschine stoppt.**
- [ ] Taste halten, **WLAN am Tablet ausschalten** (Schnelleinstellungen): **Maschine stoppt nach ca. 0,3 bis 0,4 s (Dead-man-Schalter des Servers); nach WLAN an verbindet die App neu, kein Weiterfahren.**
- [ ] Taste halten, Android-Zurück-Geste/-Taste: **Die App bleibt offen, die Fahrt läuft weiter bis zum Loslassen; erst ohne gehaltene Taste führt Zurück aus der App.**
- [ ] Schritt-Jog (Schritt 1 mm) einmal tippen: **genau ein Schritt, kein Nachlaufen.**
- [ ] Reset-Taste: **Stoppt sofort, ohne Rückfrage.** Halt-Taste (Feed Hold) während einer Fahrt: **Maschine hält an, Taste wechselt zu "Fortsetzen".**

### Anzeige und Gesten
- [ ] Navigationsleiste/Gestenbereich/Chrome-Adressleiste (blendet beim Scrollen aus): **Kein Inhalt wird abgeschnitten oder liegt unter den Systemleisten; Tasten unten gut erreichbar.**
- [ ] Von oben nach unten wischen auf der Seite: **Kein Pull-to-Refresh, kein Neuladen.**
- [ ] Rotation Hoch/Quer (mehrfach, auch während einer Jog-Taste): **Layout wechselt (Navigation links/Rail bzw. unten), nichts springt aus dem Bild; laufende Fahrt stoppt beim Wechsel nicht unkontrolliert (Taste losgelassen = Stopp).**
- [ ] Split-Screen / Multi-Window (App neben eine zweite stellen, Fenstergröße ändern): **Layout passt sich an (auch schmale/kleine Fenster), nichts wird abgeschnitten; beim Teilen mit gehaltener Taste Stopp.**
- [ ] Doppeltippen und Pinch-Zoom auf Tasten/Seite: **Kein Zoomen, kein Textmarkieren auf Tasten; kein Kontextmenü/Auswahlgriffe beim langen Drücken.**
- [ ] Hell/Dunkel (Menü: Auto/Hell/Dunkel): **Wechsel sofort, Text überall lesbar; die Statusleiste/Chrome-Leiste passt farblich zum Hintergrund.**
- [ ] Menü: Sprache auf Deutsch: **Alle Texte deutsch, nichts abgeschnitten, besonders die Tasten "Halt" und "Reset" in der schmalen Leiste (Hochformat).**

### Console
- [ ] In das Eingabefeld tippen (`$$`, Senden): **Bildschirmtastatur öffnet; Layout wird kleiner, Eingabefeld und Senden-Taste bleiben sichtbar (nicht von der Tastatur verdeckt); Antwort erscheint im Log.**
- [ ] Tastatur schließen (Zurück/Tastatur-Taste): **Layout springt in die Normalgröße zurück, kein Rest-Leerraum.**

### Run / Dateien
- [ ] Run: Datei hochladen ("Datei laden", Quelle Downloads bzw. Google Drive im Android-Dateiauswahl-Dialog): **Dateiauswahl öffnet; Datei erscheint mit Name und Vorschau (Werkzeugweg).**
- [ ] Kurzen Job starten (Luftschnitt), Fortschritt beobachten: **Fortschritt, Zeit und Zeile aktualisieren laufend; Halt/Fortsetzen funktioniert; Overrides (-10/-1/+1/+10) ändern den Prozentwert.**
- [ ] Langer Job (> 10 min), Bildschirm-Timeout kurz (30 s), Tablet nicht anfassen: **Bildschirm bleibt an, solange der Job läuft (Screen Wake Lock); nach Job-Ende schaltet der Bildschirm nach dem normalen Timeout ab. Falls das Tablet trotzdem dunkel wird: Anzeige nach Entsperren zeigt den aktuellen Stand (ggf. kurzes Neuverbinden), Job lief weiter.**
- [ ] Während des Jobs WLAN kurz aus/an: **Job läuft auf der Maschine weiter, App verbindet neu und zeigt wieder den Fortschritt.**
- [ ] Während des Jobs Android-Zurück: **App bleibt offen (Sheets schließen sich zuerst).**

### Macros
- [ ] Macro antippen, Sheet prüfen, ausführen: **Code mit Zeilennummern sichtbar, Hinweis/Badges stimmen, Ausführen startet erst nach Bestätigung (bei Bewegung).**

### Verknüpfung / PWA
- [ ] Per HTTP: Menü > "Zum Startbildschirm hinzufügen", Start über das Icon: **Seite öffnet in Chrome, Anmeldung bleibt erhalten.**
- [ ] Per HTTPS (oder Flag): Menü > "App installieren", Start über das Icon: **Eigenes Fenster ohne Adressleiste, Statusleistenfarbe passt zum Thema, Anmeldung bleibt erhalten.**
- [ ] (HTTPS) App beenden, Server stoppen, App öffnen: **Offline-Hinweis statt weißer Seite.**

## Ergebnis festhalten
Pro Fehlschlag: Punkt, Gerät/Android- und Chrome-Version, was passiert ist. Alles Jog-Relevante, das **nicht** sofort stoppt, ist ein Blocker.
