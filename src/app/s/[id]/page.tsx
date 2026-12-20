import { demoAvailable } from "../../../lib/demo-api";
import { DemoCard } from "../../demo-card";
import { Recipient } from "./recipient";

export default async function SecretPage({ params }: PageProps<"/s/[id]">) {
  const { id } = await params;
  return (
    <main className="recipient">
      <h1>One link. <em>One reveal.</em></h1>
      <DemoCard title="ONE-TIME MESSAGE">
        <Recipient key={id} id={id} enabled={demoAvailable()} />
      </DemoCard>
      <p className="notice">Local demo only. Use fake credentials. Copies and screenshots cannot be prevented.</p>
    </main>
  );
}
