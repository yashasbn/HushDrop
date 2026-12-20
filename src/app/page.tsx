const principles = [
  {
    number: "01",
    title: "Encrypt in the browser",
    description:
      "The planned flow encrypts your message before it leaves your device.",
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
      "The recipient will deliberately claim the message before it expires.",
  },
];

export default function Home() {
  return (
    <div className="shell">
      <header className="site-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">h</span>
          HushDrop<span className="brand-dot">.</span>
        </div>
        <span className="status"><span aria-hidden="true" /> In development</span>
      </header>

      <main>
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="eyebrow"><span aria-hidden="true" /> A quieter way to share</p>
            <h1 id="hero-title">Some things are better <em>left unsaid.</em></h1>
            <p className="intro">
              HushDrop is being built for sharing a secret through a short-lived,
              one-time link instead of leaving it in a chat history.
            </p>
            <div className="notice" role="note">
              <strong>Not ready for secrets.</strong>
              <span>
                This is the foundation, not a working vault. Use only fake
                credentials in development.
              </span>
            </div>
          </div>
          <div className="preview" aria-label="Project status">
            <div className="preview-top">
              <span className="preview-icon" aria-hidden="true">✳</span>
              <span>DESIGN PREVIEW</span>
            </div>
            <div className="preview-body">
              <div className="lock" aria-hidden="true">⌁</div>
              <h2>One link. One reveal.</h2>
              <p>
                Secret creation and claiming are coming in a later milestone.
              </p>
              <div className="preview-action">Coming soon</div>
            </div>
            <div className="preview-bottom">
              <span><span className="small-dot" /> Foundation in progress</span>
              <span>01 / 05</span>
            </div>
          </div>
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
      <footer>
        <span>HushDrop <span aria-hidden="true">✳</span> A work in progress.</span>
        <span>Not approved for enterprise credentials.</span>
      </footer>
    </div>
  );
}
