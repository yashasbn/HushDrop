import { sharingMode } from "../lib/demo-api";
import { DemoCard } from "./demo-card";
import { Sender } from "./sender";

const principles = [
  {
    number: "01",
    title: "Encrypt in the browser",
    description:
      "Your browser encrypts the message before it leaves your device.",
  },
  {
    number: "02",
    title: "Share a sensitive link",
    description:
      "Anyone with the complete link may be able to open it. Share it carefully.",
  },
  {
    number: "03",
    title: "Reveal once",
    description:
      "Loading the page does not claim the message. The recipient chooses when to reveal it.",
  },
];

export default function Home() {
  const mode = sharingMode();
  return (
    <main>
      <section className={mode ? "hero sharing" : "hero"} aria-labelledby="hero-title">
        <div className="hero-copy">
          <p className="eyebrow"><span aria-hidden="true" /> A quieter way to share</p>
          <h1 id="hero-title">Some things are better <em>left unsaid.</em></h1>
          <p className="intro">
            {mode
              ? "Make a one-time link instead of leaving a message in chat. Anyone with the full link can reveal it first."
              : "HushDrop is being built for sharing a secret through a short-lived, one-time link instead of leaving it in a chat history."}
          </p>
          <div className="notice" role="note">
            <strong>Not ready for secrets.</strong>
            <span>
              Use only fake credentials. {mode === "demo"
                ? "This local demo works only on this device."
                : mode === "production" ? "This deployment is experimental."
                : "Sharing is currently disabled."}
            </span>
          </div>
        </div>
        {mode ? (
          <DemoCard title={mode === "demo" ? "LOCAL DEMO" : "EXPERIMENTAL SHARING"}>
            <Sender />
          </DemoCard>
        ) : (
          <div className="preview" aria-label="Project status">
            <div className="preview-top">
              <span className="preview-icon" aria-hidden="true">✳</span>
              <span>DESIGN PREVIEW</span>
            </div>
            <div className="preview-body">
              <div className="lock" aria-hidden="true">⌁</div>
              <h2>One link. One reveal.</h2>
              <p>
                Try creating and revealing a message in the local demo.
              </p>
              <div className="preview-action">Sharing disabled</div>
            </div>
            <div className="preview-bottom">
              <span><span className="small-dot" /> Local testing in progress</span>
            </div>
          </div>
        )}
      </section>

      <section className="how" aria-labelledby="how-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">THE IDEA</p>
            <h2 id="how-title">Simple by intention.</h2>
          </div>
          <p>A little more care for the things you share.</p>
        </div>
        <div className="principles">
          {principles.map((principle) => (
            <article key={principle.number}>
              <span className="step-number">{principle.number}</span>
              <h3>{principle.title}</h3>
              <p>{principle.description}</p>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}
