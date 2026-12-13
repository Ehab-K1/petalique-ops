import Nav from "./Nav";

/*
 * Loading screens. Each route's loading.js shows one of these the instant a link is
 * clicked, while the server gathers the page's data. The rail and the top edge stay
 * put (Nav without a user), and the sheet shows the page's shape in soft placeholder
 * stock with a light sweep passing over it. When the real page arrives it replaces
 * this and settles in from top to bottom (see "reveal" in app/motion.css).
 *
 *   variant: "today" | "list" | "board" | "detail" | "report" | "form"
 */

const S = ({ w, h, r, className = "", style }) => (
  <span className={"skel " + className} style={{ width: w, height: h, borderRadius: r, ...style }} />
);

function Head({ action = true }) {
  return (
    <div className="sk-head">
      <div>
        <S className="skel-title" />
        <S className="skel-sub" />
      </div>
      {action && <S w={132} h={38} r={99} />}
    </div>
  );
}

function Figures({ n = 4 }) {
  return (
    <div className="sk-figures">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="sk-figure">
          <S w="46%" h={11} />
          <S w="68%" h={28} style={{ marginTop: 12 }} />
          <S w="38%" h={10} style={{ marginTop: 10 }} />
        </div>
      ))}
    </div>
  );
}

function Toolbar() {
  return (
    <div className="sk-toolbar">
      <S w={260} h={38} r={99} />
      <S w={86} h={30} r={99} />
      <S w={86} h={30} r={99} />
      <S w={86} h={30} r={99} />
      <span style={{ flex: 1 }} />
      <S w={96} h={34} r={99} />
    </div>
  );
}

const ROW_WIDTHS = [62, 48, 70, 54, 66, 44, 58, 50];

function Ledger({ rows = 8 }) {
  return (
    <div className="card sk-ledger">
      <div className="sk-row sk-row-head">
        <S w="18%" h={10} /><S w="12%" h={10} /><S w="10%" h={10} /><S w="9%" h={10} style={{ marginLeft: "auto" }} />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="sk-row">
          <S w={34} h={34} r={99} className="sk-avatar" />
          <div className="sk-cell">
            <S w={`${ROW_WIDTHS[i % 8]}%`} h={12} />
            <S w={`${ROW_WIDTHS[(i + 3) % 8] - 18}%`} h={10} style={{ marginTop: 8 }} />
          </div>
          <S w={78} h={12} className="sk-mid" />
          <span className="sk-bead"><S w={9} h={9} r={99} /><S w={58} h={11} /></span>
          <S w={70} h={13} className="sk-money" />
        </div>
      ))}
    </div>
  );
}

function Board() {
  const cols = [3, 2, 4, 2];
  return (
    <div className="sk-board">
      {cols.map((cards, c) => (
        <div key={c} className="sk-col">
          <div className="sk-col-head"><S w="52%" h={12} /><S w={26} h={18} r={99} /></div>
          {Array.from({ length: cards }, (_, i) => (
            <div key={i} className="card sk-ticket">
              <S w="74%" h={12} />
              <S w="48%" h={10} style={{ marginTop: 9 }} />
              <div className="sk-ticket-foot"><S w={26} h={26} r={99} /><S w={60} h={12} /></div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Detail() {
  return (
    <>
      <S w={90} h={12} style={{ marginBottom: 18 }} />
      <Head />
      <div className="sk-beads">
        {Array.from({ length: 6 }, (_, i) => <S key={i} w={14} h={14} r={99} />)}
      </div>
      <div className="sk-split">
        <div className="card sk-pad">
          {[80, 64, 72, 50, 68].map((w, i) => (
            <div key={i} className="sk-pair"><S w="26%" h={10} /><S w={`${w * 0.6}%`} h={12} /></div>
          ))}
        </div>
        <div className="card sk-pad">
          <S w="40%" h={13} />
          {[90, 76, 84].map((w, i) => <S key={i} w={`${w}%`} h={11} style={{ marginTop: 14 }} />)}
          <S w="100%" h={120} r={12} style={{ marginTop: 22 }} />
        </div>
      </div>
    </>
  );
}

function Today() {
  return (
    <>
      <Head action={false} />
      <div className="card sk-pad">
        <S w="72%" h={14} /><S w="58%" h={14} style={{ marginTop: 12 }} />
      </div>
      <Figures />
      <div className="sk-split">
        <div className="card sk-pad sk-timeline">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="sk-tl"><S w={12} h={12} r={99} /><div className="sk-cell"><S w={`${ROW_WIDTHS[i]}%`} h={12} /><S w="34%" h={10} style={{ marginTop: 8 }} /></div></div>
          ))}
        </div>
        <div className="card sk-pad">
          <S w="44%" h={13} />
          <div className="sk-bars">{[46, 70, 38, 88, 60, 74, 52].map((h, i) => <S key={i} w="10%" h={`${h}%`} r={6} />)}</div>
        </div>
      </div>
    </>
  );
}

function Report() {
  return (
    <>
      <Head />
      <Toolbar />
      <Figures n={5} />
      <div className="card sk-pad">
        <S w="30%" h={13} />
        <div className="sk-bars sk-bars-wide">{[40, 62, 55, 78, 49, 84, 66, 72, 58, 90, 70, 81].map((h, i) => <S key={i} w="5.5%" h={`${h}%`} r={5} />)}</div>
      </div>
      <Ledger rows={5} />
    </>
  );
}

function Form() {
  return (
    <>
      <Head action={false} />
      <div className="sk-tabs">{[84, 72, 96, 64].map((w, i) => <S key={i} w={w} h={30} r={99} />)}</div>
      <div className="card sk-pad sk-form">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i}><S w="30%" h={10} /><S w="100%" h={40} r={10} style={{ marginTop: 8 }} /></div>
        ))}
      </div>
    </>
  );
}

export default function Skeleton({ variant = "list" }) {
  let body;
  if (variant === "today") body = <Today />;
  else if (variant === "board") body = <><Head /><Toolbar /><Board /></>;
  else if (variant === "detail") body = <Detail />;
  else if (variant === "report") body = <Report />;
  else if (variant === "form") body = <Form />;
  else body = <><Head /><Toolbar /><Ledger /></>;

  return (
    <>
      <Nav user={null} />
      <div className="page sk-page" aria-busy="true" aria-label="Loading">
        {body}
      </div>
    </>
  );
}
