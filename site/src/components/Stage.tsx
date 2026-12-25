// One wall of nine running pieces, seen four ways as the page scrolls:
//   0  one piece on an empty page, changing as a search is typed
//   1  all nine, in the app's window
//   2  three of them, which the agent has put forward
//   3  the one that was picked, alone again
import { useEffect, useRef, useState } from "react"

import { InstallButton } from "@/components/InstallButton"
import { pieces } from "@/lib/pieces"
import { product } from "@/lib/product"

const WIDE = 720
const TALL = 448
/** Where each part of the scroll starts and ends, in screens. */
const ZOOM = [0, 1] as const
const DEAL = [1.45, 2.2] as const
const TAKE = [2.75, 3.6] as const
const END = 3.7

const at = (name: string) => pieces.findIndex((piece) => piece.name === name)
/** The order the first screen shows them in. */
const order = [
  "CircularGallery",
  "SplitFlapText",
  "Globe",
  "TiltedCard",
  "Folder",
  "Silk",
  "Stack",
  "Text Scramble",
  "Counting Number",
].map(at)
const shortlist = [
  { n: at("CircularGallery"), why: "All of them, going by in a curve." },
  { n: at("Stack"), why: "One at a time, like a pile of prints." },
  { n: at("TiltedCard"), why: "Just the best one, with some depth." },
]

const MIDDLE = 4
function hang(n: number) {
  const wall = pieces.map((_, i) => i)
  wall[n] = MIDDLE
  wall[MIDDLE] = n
  return wall
}

const clamp = (n: number) => Math.min(1, Math.max(0, n))
const between = (n: number, a: number, b: number) => clamp((n - a) / (b - a))
const smooth = (n: number) => n * n * n * (n * (n * 6 - 15) + 10)
const mix = (a: number, b: number, t: number) => a + (b - a) * t

interface Spot {
  x: number
  y: number
  k: number
}
const mid = (a: Spot, b: Spot, t: number): Spot => ({
  x: mix(a.x, b.x, t),
  y: mix(a.y, b.y, t),
  k: Math.exp(mix(Math.log(a.k), Math.log(b.k), t)),
})

export function Stage() {
  const root = useRef<HTMLElement>(null)
  const [cur, setCur] = useState(order[0])
  const [query, setQuery] = useState(pieces[order[0]].q)
  const [ready, setReady] = useState(1)
  const [picked, setPicked] = useState(-1)
  // Which piece hangs where. The one on the first screen always has the middle place,
  // so the others arrive from every side of it.
  const [hung, setHung] = useState(() => hang(order[0]))
  const [step, setStep] = useState(0)
  const engine = useRef<{
    show: (n: number) => void
    pick: (n: number) => void
  }>(null)

  useEffect(() => {
    const el = root.current!
    const get = (name: string) =>
      el.querySelector<HTMLElement>(`[data-${name}]`)!
    const stage = get("stage")
    const frame = get("frame")
    const panel = get("window")
    const browse = get("browse")
    const short = get("short")
    const list = get("list")
    const listed = get("listed")
    const tiles = [...el.querySelectorAll<HTMLElement>("[data-tile]")]
    const words = [...el.querySelectorAll<HTMLElement>("[data-from]")].map(
      (node) => ({
        node,
        from: node.dataset.from!.split(" ").map(Number),
        to: node.dataset.to?.split(" ").map(Number),
      })
    )
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches

    let W = 0
    let H = 0
    let hero: Spot = { x: 0, y: 0, k: 1 }
    let box = { x: 0, y: 0 }
    let slots: (Spot | null)[] = []
    let deals = new Map<number, Spot>()
    let now = order[0] // the piece on the first screen
    let wall = hang(now)
    let under = -1 // the one it is being drawn over
    let choice = shortlist[0].n
    let p = 0
    let shown = -1

    /** Where a placeholder in the window sits on the stage, before any transform. */
    const spot = (node: HTMLElement): Spot => {
      let x = node.offsetWidth / 2
      let y = node.offsetHeight / 2
      let up: HTMLElement | null = node
      while (up && up !== stage) {
        x += up.offsetLeft
        y += up.offsetTop
        up = up.offsetParent as HTMLElement | null
      }
      return { x, y, k: node.offsetWidth / WIDE }
    }

    function measure() {
      W = stage.offsetWidth
      H = stage.offsetHeight
      hero = spot(frame)
      box = { x: panel.offsetLeft, y: panel.offsetTop }
      slots = [...browse.querySelectorAll<HTMLElement>("[data-slot]")].map(
        (slot) => (slot.offsetParent ? spot(slot) : null)
      )
      deals = new Map(
        [...short.querySelectorAll<HTMLElement>("[data-slot]")].map((slot) => [
          Number(slot.dataset.slot),
          spot(slot),
        ])
      )
      draw()
    }

    function put(n: number, s: Spot, seen: number, high: number) {
      const { style } = tiles[n]
      style.transform = `translate(${s.x - (WIDE / 2) * s.k}px, ${s.y - (TALL / 2) * s.k}px) scale(${s.k})`
      style.opacity = String(seen)
      style.visibility = seen > 0 ? "visible" : "hidden"
      style.zIndex = String(high)
      style.borderRadius = `${mix(8, 4, clamp((s.k - 0.4) / 0.5)) / s.k}px`
    }

    function draw() {
      const zoom = smooth(between(p, ...ZOOM))
      const deal = smooth(between(p, ...DEAL))
      const take = smooth(between(p, ...TAKE))
      const home = slots[MIDDLE]
      if (!home) return

      // The camera: how big the wall is drawn, and where the current piece sits in view.
      const eye = mid(hero, home, zoom)
      const grow = eye.k / home.k
      // Far enough apart at the start that the first screen holds one piece.
      const step = { x: Infinity, y: Infinity }
      for (const s of slots) {
        if (!s) continue
        const dx = Math.abs(s.x - home.x)
        const dy = Math.abs(s.y - home.y)
        if (dx > 5) step.x = Math.min(step.x, dx)
        if (dy > 5) step.y = Math.min(step.y, dy)
      }
      const start = hero.k / home.k
      const apart = {
        x: Math.max(1, (W / 2 + WIDE * hero.k * 0.5 + 40) / (step.x * start)),
        y: Math.max(
          1,
          (H - hero.y + TALL * hero.k * 0.5 + 40) / (step.y * start)
        ),
      }
      // They close up first, so that the window arrives with everything already in line.
      const close = smooth(between(p, 0, 0.62))
      const wide = mix(apart.x, 1, close)
      const high = mix(apart.y, 1, close)

      tiles.forEach((_, n) => {
        const slot = slots[wall.indexOf(n)]
        if (!slot) return put(n, hero, 0, 0)
        const grid: Spot = {
          x: eye.x + (slot.x - home.x) * grow * wide,
          y: eye.y + (slot.y - home.y) * grow * high,
          k: slot.k * grow,
        }
        if (n === under && p < 0.02) return put(n, hero, 1, 1)
        const to = deals.get(n)
        if (!to) {
          const gone = between(p, DEAL[0], DEAL[0] + 0.35)
          grid.k *= 1 - gone * 0.08
          return put(n, grid, 1 - gone, n === now ? 3 : 2)
        }
        const dealt = mid(grid, to, deal)
        if (n === choice) return put(n, mid(dealt, hero, take), 1, 4)
        dealt.y += take * H * 1.05
        put(n, dealt, 1, 3)
      })

      const x = eye.x + (box.x - home.x) * grow
      const y = eye.y + (box.y - home.y) * grow + take * H * 1.05
      panel.style.transform = `translate(${x - box.x}px, ${y - box.y}px) scale(${grow})`
      const dim = between(p, 0.64, 0.76)
      panel.style.opacity = String(dim)
      panel.style.visibility = dim > 0 && take < 1 ? "visible" : "hidden"
      const off = between(p, DEAL[0], DEAL[0] + 0.3)
      const on = between(p, DEAL[1] - 0.25, DEAL[1])
      browse.style.opacity = String(between(p, 0.72, 0.86) - off)
      list.style.opacity = String(between(p, 0.72, 0.86))
      listed.style.opacity = String(on)
      short.style.opacity = String(on)
      short.style.visibility = on > 0 ? "visible" : "hidden"

      for (const { node, from, to } of words) {
        const seen =
          (from[0] === from[1] ? 1 : between(p, from[0], from[1])) -
          (to ? between(p, to[0], to[1]) : 0)
        node.style.opacity = String(seen)
        node.style.visibility = seen > 0 ? "visible" : "hidden"
      }
      const next =
        p < 0.02 ? 0 : p < DEAL[1] - 0.1 ? 1 : p < TAKE[1] - 0.1 ? 2 : 3
      if (next !== shown) setStep((shown = next))
      if (p > TAKE[0] - 0.05) setPicked(choice)
    }

    // The wheel moves in jumps, so the wall follows it a moment behind.
    let raf = 0
    let last = 0
    const goal = () => {
      const past = clamp(-el.getBoundingClientRect().top / (H * END)) * END
      if (!calm) return past
      return past < 0.5 ? 0 : past < 1.7 ? 1.2 : past < 2.95 ? 2.5 : END
    }
    const follow = (time: number) => {
      const to = goal()
      const dt = Math.min(64, time - (last || time - 16))
      last = time
      p =
        calm || Math.abs(to - p) < 0.0008
          ? to
          : p + (to - p) * (1 - Math.exp(-dt / 70))
      draw()
      if (p !== to) raf = requestAnimationFrame(follow)
      else raf = last = 0
    }
    const scroll = () => {
      if (!raf) raf = requestAnimationFrame(follow)
    }

    let wiping: Animation | undefined
    engine.current = {
      show(n) {
        wiping?.cancel()
        under = now
        now = n
        wall = hang(n)
        setHung(wall)
        setCur(n)
        draw()
        wiping = tiles[n].animate(
          { clipPath: ["inset(0 100% 0 0)", "inset(0 0% 0 0)"] },
          { duration: 480, easing: "cubic-bezier(.6,0,.2,1)" }
        )
        wiping.onfinish = () => {
          under = -1
          draw()
        }
      },
      pick(n) {
        choice = n
        setPicked(n)
        draw()
      },
    }

    // Types the next search, and draws the piece it finds as the words appear.
    let over = false
    const enter = () => (over = true)
    const leave = () => (over = false)
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
    let running = !calm
    async function type() {
      let turn = 0
      while (running) {
        await wait(2700)
        while (running && (p > 0.02 || over || document.hidden)) await wait(150)
        if (!running) return
        turn = (turn + 1) % order.length
        const { q } = pieces[order[turn]]
        engine.current!.show(order[turn])
        for (let n = 1; n <= q.length; n++) {
          setQuery(q.slice(0, n))
          await wait(28)
        }
      }
    }

    measure()
    p = goal()
    draw()
    el.dataset.on = ""
    let more = 1
    const fill = setInterval(() => {
      setReady(++more)
      if (more >= order.length) clearInterval(fill)
    }, 220)
    void type()
    void document.fonts.ready.then(measure)
    const size = new ResizeObserver(() => {
      measure()
      scroll()
    })
    size.observe(stage)
    addEventListener("scroll", scroll, { passive: true })
    for (const tile of tiles) {
      tile.addEventListener("pointerenter", enter)
      tile.addEventListener("pointerleave", leave)
    }
    return () => {
      running = false
      clearInterval(fill)
      size.disconnect()
      removeEventListener("scroll", scroll)
      cancelAnimationFrame(raf)
    }
  }, [])

  const alone =
    step === 0 ? cur : step === 3 ? (picked < 0 ? shortlist[0].n : picked) : -1
  const taken = pieces[picked < 0 ? shortlist[0].n : picked]

  return (
    <section ref={root} className="track">
      <div className="stage" data-stage>
        <i className="frame" data-frame aria-hidden="true" />

        <div className="window" data-window>
          <img
            data-list
            className="list"
            src="/side.webp"
            width="440"
            height="1600"
            alt=""
          />
          <img
            data-listed
            className="list"
            src="/side-shortlists.webp"
            width="440"
            height="1600"
            alt=""
          />
          <div className="page browse" data-browse aria-hidden="true">
            <div className="bar">
              <b>All components</b>
              <span className="field">
                <svg viewBox="0 0 24 24">
                  <circle cx="10.5" cy="10.5" r="6.5" />
                  <path d="m15.5 15.5 5 5" />
                </svg>
                3d tilt card, number counter…
              </span>
            </div>
            <ol>
              {hung
                .map((n) => pieces[n])
                .map((piece) => (
                  <li key={piece.name}>
                    <div className="thumb" data-slot />
                    <b>{piece.name}</b>
                    <span className="from">
                      <i style={{ background: piece.dot }} />
                      {piece.library}
                    </span>
                  </li>
                ))}
            </ol>
          </div>
          <div className="page short" data-short>
            <div className="bar">
              <b>
                Photos for the portfolio
                <small>claude-code in portfolio</small>
              </b>
            </div>
            <ol>
              {shortlist.map(({ n, why }) => (
                <li key={n}>
                  <button
                    type="button"
                    aria-pressed={picked === n}
                    onClick={() => engine.current?.pick(n)}
                  >
                    <span className="thumb" data-slot={n} />
                    <span className="about">
                      <i className="dot" />
                      <b>{pieces[n].name}</b>
                      <span>{why}</span>
                      <small>
                        React Bits, MIT + Commons Clause, check its terms
                      </small>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="note">
              <span>
                Add a note for the agent
                <em>, such as “slower, and only on hover”</em>
              </span>
              <span className="reject">Reject All</span>
              <button
                type="button"
                disabled={picked < 0}
                onClick={() =>
                  scrollTo({
                    top: root.current!.offsetTop + innerHeight * END,
                    behavior: "smooth",
                  })
                }
              >
                Pick
              </button>
            </div>
          </div>
        </div>

        {pieces.map((piece, n) => (
          <div
            key={piece.name}
            className="tile"
            data-tile
            data-first={n === order[0] || undefined}
            style={{ background: piece.ground }}
            inert={n !== alone}
            role="group"
            aria-label={`${piece.name}, running`}
          >
            {order.indexOf(n) < ready && piece.show()}
          </div>
        ))}

        <div className="say side" data-from="0 0" data-to="0.02 0.24">
          <div>
            <h1>
              <span className="sr-only">Look up any UI component</span>
              <span aria-hidden="true">
                Look up
                <br />
                {query}
                <i className="caret" />
              </span>
            </h1>
            <p className="line">{product.line}</p>
          </div>
          <p className="name" aria-hidden="true">
            {pieces[cur].name}
            <span>{pieces[cur].library}</span>
          </p>
          <div>
            <InstallButton />
          </div>
        </div>

        <div className="over" data-from="0.86 1" data-to="1.42 1.6">
          <h2>Everything in one place.</h2>
          <p>
            Search every library by what its components do, and watch them run.
          </p>
        </div>
        <div className="over" data-from="1.95 2.2" data-to="2.72 2.9">
          <h2>Your agent looks. You pick.</h2>
          <p>It searches the same libraries, then shows you a few and waits.</p>
        </div>

        <div className="say side" data-from="3.3 3.6">
          <div>
            <h2>All yours.</h2>
            <p className="line">
              Copy the source, or a prompt for your agent. Free and open source.
            </p>
          </div>
          <p className="name" aria-hidden="true">
            {taken.name}
            <span>{taken.library}</span>
          </p>
          <div>
            <InstallButton />
          </div>
        </div>
      </div>
    </section>
  )
}
