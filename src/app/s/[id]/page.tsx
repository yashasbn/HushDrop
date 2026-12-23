import { sharingMode } from "../../../lib/demo-api";
import { DemoCard } from "../../demo-card";
import { Recipient } from "./recipient";

export default async function SecretPage({ params }: PageProps<"/s/[id]">) {
  const { id } = await params;
  const mode = sharingMode();
  return (
    <main className="recipient">
      <h1>One link. <em>One reveal.</em></h1>
      <DemoCard title="ONE-TIME MESSAGE">
        <Recipient key={id} id={id} enabled={!!mode} />
      </DemoCard>
      <p className="notice">{mode === "demo" ? "Local demo only. " : ""}Use fake credentials. Copies and screenshots cannot be prevented.</p>
    </main>
  );
}
