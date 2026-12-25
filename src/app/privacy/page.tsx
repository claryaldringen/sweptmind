import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BUSINESS_INFO } from "@/lib/business-info";

export const metadata: Metadata = {
  title: "Privacy Policy - SweptMind",
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-6 py-12">
      <Link
        href="/"
        className="text-muted-foreground hover:text-foreground mb-8 inline-flex items-center gap-1 text-sm transition-colors"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to SweptMind
      </Link>

      <h1 className="mb-8 text-3xl font-bold">Privacy Policy</h1>
      <p className="text-muted-foreground mb-8 text-sm">Last updated: December 25, 2026</p>

      <div className="prose dark:prose-invert max-w-none space-y-6 text-sm leading-relaxed">
        <section>
          <h2 className="mb-3 text-xl font-semibold">1. Introduction</h2>
          <p>
            SweptMind (&quot;we&quot;, &quot;our&quot;, &quot;the app&quot;) is a task management
            application. This Privacy Policy explains how we collect, use, and protect your personal
            information when you use our service at sweptmind.com and our Android and desktop
            applications. The operator of SweptMind and the controller of your personal data is
            listed in the Contact section below.
          </p>
        </section>

        <section>
          <h2 className="mb-3 text-xl font-semibold">2. Information We Collect</h2>

          <h3 className="mt-4 mb-2 text-lg font-medium">Account Information</h3>
          <p>
            When you create an account with an email address and password, we store your name, your
            email address, and a hash of your password (never the password itself). If you sign in
            with Google, we receive your name, email address, and profile picture from Google. We
            also store your language and time zone, as reported by your device, so that
            notifications arrive in your language and at your local time.
          </p>
          <p className="mt-2">
            If you ask for a password reset, we send a one-time link to your email address. The link
            is valid for 60 minutes and we store only a hash of its token.
          </p>

          <h3 className="mt-4 mb-2 text-lg font-medium">Task Data</h3>
          <p>
            We store the tasks, lists, steps, notes, tags, due dates, reminders, saved places, and
            other content you create within the app. This data is essential for providing the
            service.
          </p>

          <h3 className="mt-4 mb-2 text-lg font-medium">Attachments</h3>
          <p>
            Files you attach to tasks (a Premium feature) are stored on our server and can be
            downloaded only by you while you are signed in. They are deleted when you delete the
            attachment, the task, or your account.
          </p>

          <h3 className="mt-4 mb-2 text-lg font-medium">Location Data</h3>
          <p>
            If you allow access to your location, the app uses it on your device to show which of
            your saved places and tasks are nearby. Your current location is not stored on our
            servers; the last known position is kept only in your browser or app.
          </p>
          <p className="mt-2">
            Places you save (their name, coordinates, and radius) are stored as part of your task
            data. When you search for a place or save your current position as a place, your browser
            or app sends the search text or the coordinates directly to the map services listed in
            section 4, which return the name and position of the place. If precise location is not
            available, the app estimates your approximate position from your IP address using the IP
            geolocation services listed in section 4.
          </p>
          <p className="mt-2">
            In the Android app, if you turn on location reminders, the app uses your location in the
            background, even when the app is closed or not in use, to notify you when you are near a
            place attached to a task. This happens entirely on your device: your location is not
            sent to our servers or shared with anyone. Before showing such a notification, the app
            asks our server whether the task is still open; this request does not contain your
            location or the place. You can turn location reminders off in Settings at any time.
          </p>

          <h3 className="mt-4 mb-2 text-lg font-medium">Contacts (Android app, optional)</h3>
          <p>
            When a task looks like a phone call (for example &quot;call John&quot;), the Android app
            can offer to find the phone number in your phone&apos;s contacts. The app asks for
            permission to read contacts only after you tap &quot;Find the number in contacts&quot;.
            The search runs on your phone and returns only the contacts matching the name from the
            task, so that you can tap a number to call it. Your contacts are not sent to our
            servers, are not stored by SweptMind, and are not shared with anyone. The app only reads
            contacts; it never changes them. You can withdraw the permission at any time in your
            phone&apos;s settings.
          </p>

          <h3 className="mt-4 mb-2 text-lg font-medium">Push Notifications</h3>
          <p>
            If you enable push notifications, we store an identifier of your device or browser (a
            push token or push subscription) to deliver reminders. Notifications contain the titles
            of the tasks they remind you of and pass through the push service of your platform (see
            section 4). You can disable notifications at any time in Settings or in your device or
            browser settings.
          </p>

          <h3 className="mt-4 mb-2 text-lg font-medium">Calendar Synchronization (optional)</h3>
          <p>
            If you connect Google Calendar, we store the access tokens issued by Google and
            synchronize your tasks with events in your calendar. If you turn on the calendar feed,
            your tasks with dates are available to calendar applications through a secret link that
            only you know.
          </p>

          <h3 className="mt-4 mb-2 text-lg font-medium">Sharing with Other Users</h3>
          <p>
            If you connect with another SweptMind user, they see your name, email address, and
            profile picture, and the tasks you choose to share with them.
          </p>

          <h3 className="mt-4 mb-2 text-lg font-medium">Payments</h3>
          <p>
            Premium is a one-off payment for a period (a month or a year) that does not renew
            automatically. Payments for Premium and donations are handled by our own accounting
            service. It assigns each payment a variable symbol and matches the incoming bank
            transfer by it; SweptMind passes it an internal account identifier, never your name or
            email. When you pay by bank transfer, the accounting service sees the details that come
            with every transfer (such as the account number and the name of its holder); the
            SweptMind app does not store them. If you pay by card, the payment is processed by
            Stripe; we never see or store your card details. Card subscriptions started earlier keep
            running through Stripe until they are cancelled. The Android app does not offer
            purchases.
          </p>

          <h3 className="mt-4 mb-2 text-lg font-medium">Technical Data</h3>
          <p>
            To protect the service from abuse, we briefly process the IP address of requests (for
            example to limit repeated sign-in and password reset attempts). We do not use analytics
            or advertising tools.
          </p>
        </section>

        <section>
          <h2 className="mb-3 text-xl font-semibold">3. How We Use Your Information</h2>
          <ul className="list-disc space-y-1 pl-6">
            <li>To provide, maintain, and improve the task management service</li>
            <li>To send you task reminders and due date notifications</li>
            <li>To sync your data across devices</li>
            <li>To authenticate your identity and let you recover access to your account</li>
            <li>To process payments for Premium and donations</li>
          </ul>
          <p className="mt-3">
            We do not sell your personal data. We do not use your data for advertising. We do not
            share your data with third parties except as described below.
          </p>
        </section>

        <section>
          <h2 className="mb-3 text-xl font-semibold">4. Third-Party Services</h2>
          <p>We use the following third-party services:</p>
          <ul className="list-disc space-y-1 pl-6">
            <li>
              <strong>Hetzner</strong> &mdash; the server and database that run SweptMind
            </li>
            <li>
              <strong>Google OAuth</strong> &mdash; authentication (we receive your name, email, and
              profile picture)
            </li>
            <li>
              <strong>Google Calendar</strong> &mdash; bidirectional calendar synchronization, only
              if you connect it (we create, read, update, and delete calendar events that correspond
              to your tasks)
            </li>
            <li>
              <strong>Firebase Cloud Messaging</strong> (Google) and the push service of your
              browser &mdash; push notification delivery
            </li>
            <li>
              <strong>Stripe</strong> &mdash; card payments
            </li>
            <li>
              <strong>OpenAI</strong> &mdash; optional AI features for Premium users. The title of
              the analyzed task and its steps are sent for processing together with the names of
              your lists and the titles of some of your other open and recently completed tasks.
              Notes, attachments, and your contact details are not sent. You can turn AI off in
              Settings.
            </li>
            <li>
              <strong>OpenStreetMap Nominatim and Photon (Komoot)</strong> &mdash; searching for
              places and naming a position; your browser or app sends them the search text or
              coordinates directly
            </li>
            <li>
              <strong>ipapi.co, ip-api.com, ipwho.is, and geojs.io</strong> &mdash; approximate
              position from your IP address when precise location is not available and for ordering
              place search results; your browser or app contacts them directly
            </li>
            <li>
              <strong>An email delivery provider</strong> &mdash; sending password reset emails to
              your email address
            </li>
            <li>
              <strong>GitHub</strong> &mdash; the desktop app checks GitHub for a new version;
              installation files of the apps are downloaded from GitHub
            </li>
          </ul>
        </section>

        <section>
          <h2 className="mb-3 text-xl font-semibold">5. Data Storage</h2>
          <p>
            Your data is stored in a PostgreSQL database on a server rented from Hetzner. Data is
            encrypted in transit (TLS). We retain your data for as long as your account is active;
            when you delete your account, your data is deleted from the service immediately. Daily
            backups are kept for about two weeks, so deleted data disappears from them within that
            time. Records of received payments are kept for the period required by law. To let the
            app work offline, a copy of your tasks is also kept in your browser or app on your
            device; it is removed when you sign out.
          </p>
        </section>

        <section>
          <h2 className="mb-3 text-xl font-semibold">6. Your Rights</h2>
          <p>You have the right to:</p>
          <ul className="list-disc space-y-1 pl-6">
            <li>Access your personal data and have it corrected</li>
            <li>Receive a copy of your data</li>
            <li>
              Delete your account and all associated data at any time in Settings (
              <Link href="/delete-account" className="text-primary underline">
                how to delete your account
              </Link>
              )
            </li>
            <li>Disconnect Google Calendar at any time in Settings</li>
            <li>
              Disable location access, access to contacts, and push notifications in your device or
              browser settings
            </li>
            <li>
              Lodge a complaint with a data protection authority (in the Czech Republic, the Office
              for Personal Data Protection, uoou.gov.cz)
            </li>
          </ul>
          <p className="mt-3">
            To exercise these rights, contact us at{" "}
            <a href="mailto:info@sweptmind.com" className="text-primary underline">
              info@sweptmind.com
            </a>
            .
          </p>
        </section>

        <section>
          <h2 className="mb-3 text-xl font-semibold">7. Cookies</h2>
          <p>
            We use essential cookies for authentication and language preferences, and local storage
            in your browser or app for settings and the offline copy of your data. We do not use
            tracking or advertising cookies.
          </p>
        </section>

        <section>
          <h2 className="mb-3 text-xl font-semibold">8. Changes to This Policy</h2>
          <p>
            We may update this Privacy Policy from time to time. We will notify you of significant
            changes via the app or email.
          </p>
        </section>

        <section>
          <h2 className="mb-3 text-xl font-semibold">9. Contact</h2>
          <p>
            If you have questions about this Privacy Policy, contact us at{" "}
            <a href="mailto:info@sweptmind.com" className="text-primary underline">
              info@sweptmind.com
            </a>
            .
          </p>
          <p className="mt-2">
            {BUSINESS_INFO.name}
            <br />
            {BUSINESS_INFO.address}, Czech Republic
            <br />
            Company ID (IČO): {BUSINESS_INFO.businessId}, VAT ID: {BUSINESS_INFO.vatId}
          </p>
        </section>
      </div>
    </div>
  );
}
