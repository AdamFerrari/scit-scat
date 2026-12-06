/** The game's name and suits: big on the start page, small in the top bar. */
export function Logo() {
  return (
    <>
      Scit Scat <span aria-hidden="true">♠♥♦♣</span>
    </>
  );
}

/** Opens the instructions in a new tab, so nobody loses their place in a game. */
export function HelpLink() {
  return (
    <a className="help-link" href="/instructions.html" target="_blank" rel="noopener">
      How to play
    </a>
  );
}

/** A slim bar for screens without their own header: the logo and the help link. */
export function TopBar() {
  return (
    <div className="top-bar">
      <span className="logo">
        <Logo />
      </span>
      <HelpLink />
    </div>
  );
}
