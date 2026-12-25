# Google Play – Data safety a oprávnění `READ_CONTACTS`

Podklad pro formulář **App content → Data safety** v Play Console a pro otázky ke
kontaktům. Vychází z kódu ke dni 25. 12. 2026 (větev `fix/audit-2026-12`). Anglické texty
jsou určené ke vložení do konzole, české poznámky vysvětlují, proč je odpověď taková.

Android aplikace je WebView nad `https://sweptmind.com` (`apps/mobile/capacitor.config.ts`,
`cleartext: false`), takže se do formuláře počítá i to, co posílá web běžící uvnitř aplikace.
Google rozlišuje:

- **collected** – data opustí zařízení (k nám nebo k někomu dalšímu). Co se zpracuje jen
  v telefonu, se neuvádí.
- **shared** – data jdou třetí straně. Neuvádí se předání zpracovateli, který pracuje pro
  nás (service provider), ani předání, které uživatel sám vyvolal a čeká ho.

## 1. Úvodní otázky

| Otázka | Odpověď |
| --- | --- |
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all of the user data collected by your app encrypted in transit? | **Yes** – vše jde přes HTTPS/TLS |
| Which of the following methods of account creation does your app support? | **Username and password** + **OAuth** (Google) |
| Do you provide a way for users to request that their data is deleted? | **Yes** |
| Delete account URL | `https://sweptmind.com/delete-account` |
| Do you provide a way to delete some data without deleting the account? | **No** (volitelné; úkoly a přílohy jdou mazat v aplikaci, ale samostatnou stránku na to nemáme) |

Zásady ochrany soukromí (Privacy policy URL): `https://sweptmind.com/privacy`

## 2. Typy dat

U všech platí: **Is this data processed ephemerally? No**, účel jen **App functionality**
(u účtu ještě **Account management**). Žádná reklama, analytika ani marketing – v aplikaci
není žádné analytické ani reklamní SDK.

| Kategorie → typ | Collected | Shared | Povinné? | Účel | Odkud to plyne |
| --- | --- | --- | --- | --- | --- |
| Personal info → **Name** | Yes | No | Required | App functionality, Account management | registrace, Google přihlášení (`users.name`) |
| Personal info → **Email address** | Yes | No | Required | App functionality, Account management | účet, obnovení hesla e-mailem |
| Personal info → **User IDs** | Yes | No | Required | App functionality, Account management | interní ID účtu |
| Personal info → **Other info** | Yes | No | Optional | App functionality | profilový obrázek z Googlu, jazyk a časové pásmo |
| Location → **Approximate location** | Yes | Yes | Optional | App functionality | viz poznámka k poloze |
| Location → **Precise location** | Yes | Yes | Optional | App functionality | viz poznámka k poloze |
| Photos and videos → **Photos** | Yes | No | Optional | App functionality | přílohy úkolů (Premium), pokud uživatel přiloží obrázek |
| Files and docs → **Files and docs** | Yes | No | Optional | App functionality | přílohy úkolů (Premium), `/api/upload` |
| Calendar → **Calendar events** | Yes | No | Optional | App functionality | synchronizace s Google Kalendářem, jen po propojení |
| App activity → **Other user-generated content** | Yes | No | Required | App functionality | úkoly, kroky, poznámky, seznamy, štítky, uložená místa |
| Device or other IDs → **Device or other IDs** | Yes | No | Optional | App functionality | FCM token pro notifikace (`push_subscriptions`) |

**Neuvádí se (No):** Contacts, Financial info, Health and fitness, Messages, Audio files,
Web browsing, App info and performance (žádné crash logy ani diagnostika).

### Poznámky k jednotlivým typům

- **Contacts – No.** `ContactLookupPlugin` hledá číslo podle jména jen v telefonu, stránce
  vrátí nejvýš 5 shod a ta je jen zobrazí jako odkaz `tel:`. Nic se neposílá na server ani
  neukládá (`task-ai-section.tsx`, `capacitor-contacts.adapter.ts`). Zpracování jen
  v zařízení se podle pravidel Data safety nedeklaruje.
- **Location.** Upozornění podle polohy (geofence) a „Poblíž“ se počítají v telefonu a na
  server poloha nejde – kvůli nim by se poloha nedeklarovala. Poloha ale zařízení opouští
  v těchto případech:
  - uživatel uloží **aktuální polohu jako místo** – souřadnice se uloží na náš server jako
    místo a pošlou se službě Nominatim (OpenStreetMap), aby vrátila název;
  - uživatel **hledá místo** – hledaný text a poloha (přesná, nebo přibližná podle IP) jdou
    službě Photon (Komoot) kvůli řazení výsledků;
  - bez přesné polohy se přibližná poloha zjišťuje z IP u `ipapi.co`, `ip-api.com`,
    `ipwho.is`, `geojs.io`.

  Nominatim a Photon jsou veřejné služby bez smlouvy o zpracování, proto je bezpečnější
  uvést **Shared: Yes**. Šlo by hájit i „No“ (akce vyvolaná uživatelem), ale to je
  rozhodnutí majitele – viz otázky na konci.
- **Other user-generated content – Shared: No.** Názvy úkolů jdou poskytovateli AI (jen
  Premium se zapnutou AI) a do FCM v textu notifikace. Oba jsou zpracovatelé pro nás, což
  se jako „sharing“ nepočítá. Sdílení úkolu s jiným uživatelem vyvolává uživatel sám.
- **Financial info – No.** Aplikace na Androidu nákup Premium ani dary nenabízí
  (`useIsNativeApp()` / `<WebOnly>`), platby probíhají jen na webu.
- **Calendar events.** Čte a zapisuje je server přes Google API po propojení v Nastavení,
  ne z kalendáře v telefonu. Uvádíme je, protože propojení jde udělat i z aplikace.

## 3. Oprávnění `READ_CONTACTS`

`READ_CONTACTS` **nepatří** mezi oprávnění, pro která Play vyžaduje formulář „Permissions
declaration“ (ten je pro SMS, výpis hovorů, přístup ke všem souborům apod.). Stačí, že:

1. oprávnění souvisí s viditelnou funkcí a žádá se o něj v kontextu – až po klepnutí na
   „Najít číslo v kontaktech“, s vysvětlením pod tlačítkem (splněno);
2. zásady ochrany soukromí popisují, co se s kontakty děje (doplněno, oddíl „Contacts“);
3. Data safety odpovídá skutečnosti (Contacts: nesbírá se).

Kdyby se při kontrole aplikace Google na oprávnění zeptal, nebo pro pole s poznámkou pro
recenzenta, je připravený tento text:

> **Why the app needs READ_CONTACTS**
>
> SweptMind is a to-do app. When a task looks like a phone call (for example "Call John
> about the invoice"), the task detail offers a button "Find the number in contacts". Only
> after the user taps this button does the app request the READ_CONTACTS permission. The
> lookup runs entirely on the device: a native plugin queries the system contacts provider
> for the name from the task and returns at most five matching contacts with their phone
> numbers, which are shown in the task detail as tap-to-call links.
>
> Contact data never leaves the device. It is not sent to our servers, not stored by the
> app, and not shared with any third party. The app requests read access only
> (no WRITE_CONTACTS) and works without the permission – if the user declines, the feature
> simply shows a hint to open the phone's contacts.

Krátká verze (např. do poznámky k vydání pro recenzenta):

> READ_CONTACTS is used only to look up a phone number for "call somebody" tasks, on the
> device, after the user taps "Find the number in contacts". No contact data is transmitted
> or stored.

**Kde to recenzent uvidí:** Premium účet se zapnutou AI → vytvořit úkol „Zavolat Janovi“ →
otevřít detail úkolu → v návrhu AI tlačítko „Najít číslo v kontaktech“. Funkce je vidět jen
u účtu s Premium, takže do **App access** patří testovací účet s Premium.

## 4. Poloha na pozadí

`ACCESS_BACKGROUND_LOCATION` (z `packages/capacitor-geofence`) formulář „Permissions
declaration“ vyžaduje, včetně krátkého videa. Text, pokud ho v konzoli ještě nemáš:

> SweptMind lets users attach a place to a task (for example a shop) and be reminded when
> they arrive there. To do this, the app registers geofences with the system and needs
> location access in the background, so the reminder arrives even when the app is closed.
> The feature is opt-in in Settings, with an in-app explanation shown before the system
> permission dialog. Geofences are evaluated on the device; the user's location is not sent
> to our servers.

## 5. Otázky, které rozhoduje majitel

1. **Location – Shared Yes/No.** Doporučuji „Yes“ (viz výše). Alternativa je vést hledání
   míst přes vlastní server, pak by šlo o „collected“ bez „shared“.
2. **Poskytovatel AI.** Formulář ho nejmenuje, ale zásady uvádějí OpenAI – platí to pro
   produkční `LLM_BASE_URL`?
3. **Zálohy.** Pokud na serveru běží `scripts/ops/backup.sh`, zůstávají smazaná data
   v zálohách do jejich rotace. Na odpovědi ve formuláři to nic nemění, ale patří to do
   zásad (retence).
