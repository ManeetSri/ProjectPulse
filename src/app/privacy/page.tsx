import { Contact, LegalPage, operator } from "@/components/legal";

export const metadata = { title: "Privacy Policy", description: "What ProjectPulse collects, why, who can see it and how to have it removed." };

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy"
      intro={<p>ProjectPulse is a tool for managing projects, tasks, bugs and meetings in shared workspaces. This page explains what information it handles. It is run by {operator()} (“we”, “us”).</p>}
      sections={[
        { id: "collect", title: "Information we handle", body: (
          <>
            <ul>
              <li><strong>Account:</strong> your name, email address, and, if you add them, job title, time zone, theme and profile picture. Your password is handled by the sign-in service, which stores only a protected (hashed) form of it.</li>
              <li><strong>Work you and others enter:</strong> workspaces, projects, tasks, sprints, bugs, meetings, notes, comments, uploaded files, client names and contact details, and invitations (including the invited email address), and the email addresses of outside guests added to a meeting.</li>
              <li><strong>Records of activity:</strong> who did what and when, including earlier and new values of changed records, and when you were last active.</li>
              <li><strong>Notifications:</strong> your preferences, a device token if you switch on browser push, and records of email addressed to you (recipient, type and whether sending succeeded).</li>
              <li><strong>Technical data:</strong> our hosting and database providers keep ordinary server logs, such as IP address, time and the page requested.</li>
            </ul>
            <p>Please do not put special categories of personal information (for example health data), payment card numbers or government identity numbers into ProjectPulse.</p>
          </>
        ) },
        { id: "use", title: "Why we use it", body: (
          <ul>
            <li>To sign you in and provide the features you and your workspace use.</li>
            <li>To send invitations, meeting invitations, notices you have allowed, and account and security messages.</li>
            <li>To keep the service secure, find faults, and keep an audit trail that workspace administrators can read.</li>
          </ul>
        ) },
        { id: "see", title: "Who can see it", body: (
          <>
            <p>Information belongs to a workspace. Other members of your workspaces can see your name, email address, role and your work, as far as their role and project access allow. People with the Client role see only what is shared with them. Workspace owners and administrators manage members, read audit records and can export workspace data. Meeting invitation email shows you the organizer&apos;s name, and your calendar file lists you and the organizer.</p>
            <p>We do not sell personal information, show advertising, or use analytics or advertising trackers.</p>
          </>
        ) },
        { id: "providers", title: "Services that process data for us", body: (
          <>
            <ul>
              <li><strong>Supabase:</strong> database, sign-in and file storage. The database is located in Japan (Tokyo).</li>
              <li><strong>Netlify or Vercel:</strong> hosting of the website and its server functions, which run in the United States.</li>
              <li><strong>Zoom (video meetings):</strong> only where a meeting is scheduled with a Zoom link. See “Video meetings” below.</li>
              <li><strong>Google:</strong> sending email through Gmail, and delivering browser push notifications through Firebase Cloud Messaging.</li>
              <li><strong>Google Gemini (optional AI assistance):</strong> only where a workspace owner or administrator has switched it on, and only when a member asks for help. The relevant project text is then sent to Google. On Google&apos;s free tier, Google may use it to improve its products and human reviewers may read it. We do not add members&apos; names or email addresses, but text people have typed may contain information about people. We keep who asked, when and which feature, not the text sent or received.</li>
            </ul>
            <p>Your information may therefore be processed in countries other than your own, under those providers&apos; terms and safeguards.</p>
          </>
        ) },
        { id: "zoom", title: "Video meetings", body: (
          <p>Zoom meetings are created in one Zoom account that we control. We send Zoom the meeting&apos;s title, description, agenda, time and length, and a link to its page in ProjectPulse. We do not give Zoom the list of people invited: ProjectPulse emails the invitations itself. When you join, Zoom handles what you provide there, such as your name, audio, video and chat, under its own terms and privacy policy. ProjectPulse does not record meetings or receive recordings.</p>
        ) },
        { id: "google", title: "Google services", body: (
          <p>Email is sent from one Gmail account that we control, over Gmail&apos;s outgoing mail server. ProjectPulse does not ask you to connect your Google account and does not access your mail or calendar. If you open a meeting&apos;s calendar file in a calendar service, that service handles it under its own terms.</p>
        ) },
        { id: "cookies", title: "Cookies and browser storage", body: (
          <p>We set the cookies needed to keep you signed in. Your browser also stores preferences on your device, such as theme, layout and sound settings. If you enable push notifications, your browser registers a background worker and a device token; signing out or turning push off removes the registration for that device.</p>
        ) },
        { id: "keep", title: "How long we keep it", body: (
          <ul>
            <li>Account and workspace information is kept while the account or workspace exists.</li>
            <li>Deleted records go to the trash, where they can be restored. The recovery period is 30 days unless a workspace changes it; permanent deletion happens only when someone permitted does it, or automatically where that has been switched on.</li>
            <li>Data exports can be downloaded for 24 hours.</li>
            <li>Records of notification email are normally removed after about 90 days.</li>
            <li>Audit records cannot be edited or deleted through the application and are kept even after the records or workspace they describe are removed. They include the name of the person who acted.</li>
          </ul>
        ) },
        { id: "security", title: "Security", body: (
          <p>Connections use HTTPS. Access is enforced in the database for every request, files are private and downloaded through short-lived links, and secret keys stay on the server. No system is perfectly secure; please use a strong, unique password and tell us if you suspect misuse.</p>
        ) },
        { id: "rights", title: "Your choices and rights", body: (
          <>
            <p>You can change your profile, email address, password and notification choices in Settings. Depending on where you live, you may also have the right to ask for a copy of your personal information, to correct or delete it, to object to or limit its use, or to complain to your data protection authority.</p>
            <p>There is no self-service account deletion yet: ask us. Work you added to a shared workspace may remain there, and audit records are retained as described above. If your employer or client runs the workspace, you may also need to ask them. <Contact /></p>
          </>
        ) },
        { id: "children", title: "Children", body: <p>ProjectPulse is meant for work and is not intended for anyone under 16.</p> },
        { id: "changes", title: "Changes and contact", body: <p>We will update this page when our practices change, and revise the date above. <Contact /></p> },
      ]} />
  );
}
