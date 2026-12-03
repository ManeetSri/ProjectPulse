import Link from "next/link";
import { Contact, LegalPage, operator } from "@/components/legal";
import { LEGAL } from "@/lib/legal";

export const metadata = { title: "Terms of Use", description: "The rules for using ProjectPulse." };

export default function Terms() {
  return (
    <LegalPage title="Terms of Use"
      intro={<p>These terms are an agreement between you and {operator()} (“we”, “us”) about using ProjectPulse. By creating an account, accepting an invitation or using the site, you agree to them. If you use ProjectPulse for an organisation, you confirm that you may agree on its behalf.</p>}
      sections={[
        { id: "service", title: "The service", body: <p>ProjectPulse helps teams manage projects, tasks, sprints, bugs, meetings and files in shared workspaces. We may add, change or remove features.</p> },
        { id: "account", title: "Your account", body: (
          <ul>
            <li>You must be at least 16, give accurate information and keep your sign-in details to yourself.</li>
            <li>Each account is for one person. You are responsible for what is done with it, and should tell us promptly about any unauthorised use.</li>
          </ul>
        ) },
        { id: "workspaces", title: "Workspaces, roles and clients", body: (
          <p>Whoever owns or administers a workspace decides who joins it, what they may do, what clients can see, and when its content is deleted. Inviting someone means you have a proper reason to give us their email address. Your relationship with the people in your workspace is between you and them.</p>
        ) },
        { id: "content", title: "Your content", body: (
          <p>You and your organisation keep your rights in what you put into ProjectPulse. You give us permission to store, copy, transmit and display it only as needed to run and protect the service. You are responsible for having the right to upload it. Uploaded files are not checked for viruses, so treat downloads with ordinary care.</p>
        ) },
        { id: "rules", title: "Acceptable use", body: (
          <>
            <p>Do not:</p>
            <ul>
              <li>break the law, or upload content that infringes others&apos; rights, is abusive, or contains malicious software;</li>
              <li>try to reach data or workspaces you have not been given access to, probe or disrupt the service, or get around its limits;</li>
              <li>send unsolicited messages through invitations or meetings;</li>
              <li>use automated means that place an unreasonable load on the service.</li>
            </ul>
          </>
        ) },
        { id: "messages", title: "Email and notifications", body: <p>The service sends account, invitation and meeting messages. You can switch optional notifications off in Settings. Delivery of email and push messages is not guaranteed, so do not rely on them alone for anything urgent.</p> },
        { id: "availability", title: "Availability and your copies", body: (
          <p>ProjectPulse currently runs on free service plans. It may be slow, unavailable or paused, for example after inactivity or when a usage limit is reached, and we do not promise any level of uptime. <strong>Do not treat it as your only copy:</strong> automatic backups are not guaranteed, so export or save anything you cannot afford to lose.</p>
        ) },
        { id: "ending", title: "Suspension and ending", body: <p>You may stop using ProjectPulse at any time and ask us to close your account. We may suspend or end access if these terms are broken, if needed to protect the service or others, or if we stop offering it; where reasonable we will give notice and a chance to export data first.</p> },
        { id: "third", title: "Other services", body: <p>ProjectPulse relies on other providers and may link to meeting tools or other sites. Their terms apply to your use of them. How we handle personal information is described in the <Link href="/privacy">Privacy Policy</Link>.</p> },
        { id: "warranty", title: "No warranty", body: <p>The service is provided “as is” and “as available”, without warranties of any kind, to the extent the law allows. We do not promise that it will be free of errors or fit a particular purpose.</p> },
        { id: "liability", title: "Limit of liability", body: <p>To the extent the law allows, we are not liable for indirect or consequential losses, or for lost profit, revenue, data or goodwill, arising from your use of the service, and our total liability is limited to the amount you paid us for it in the previous twelve months. Nothing in these terms limits liability or rights that the law does not allow to be limited.</p> },
        { id: "changes", title: "Changes, law and contact", body: (
          <>
            <p>We may update these terms and will revise the date above; continuing to use the service means you accept the update. These terms are governed by the law of {LEGAL.country || "the country where we are established"}, without affecting protections you have where you live.</p>
            <p><Contact /></p>
          </>
        ) },
      ]} />
  );
}
