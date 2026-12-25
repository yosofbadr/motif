// The nine pieces on the wall. Each is the library's own source, copied into src/pieces unedited,
// and drawn at 720 by 448. Motif's own search puts each one first for its phrase.
import { useEffect, useState, type ReactNode } from "react"

import CircularGallery from "@/pieces/CircularGallery"
import { CountingNumber } from "@/pieces/CountingNumber"
import Folder from "@/pieces/Folder"
import { Globe } from "@/pieces/Globe"
import Silk from "@/pieces/Silk"
import SplitFlapText from "@/pieces/SplitFlapText"
import Stack from "@/pieces/Stack"
import { TextScramble } from "@/pieces/TextScramble"
import TiltedCard from "@/pieces/TiltedCard"

export interface Piece {
  /** What someone types to find it. */
  q: string
  name: string
  library: string
  dot: string
  ground: string
  show: () => ReactNode
}

const photo = (name: string) => `/photos/${name}.webp`

/** Counts up by one every so often, for pieces that need a push to move. */
function useBeat(ms: number) {
  const [beat, setBeat] = useState(0)
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const timer = setInterval(() => setBeat((n) => n + 1), ms)
    return () => clearInterval(timer)
  }, [ms])
  return beat
}

function Counting() {
  const beat = useBeat(2600)
  return (
    <CountingNumber
      number={[1836, 354, 2024, 97][beat % 4]}
      transition={{ stiffness: 90, damping: 26 }}
      className="text-[210px] leading-none font-semibold tracking-[-.06em] text-white tabular-nums"
    />
  )
}

function Opening() {
  const beat = useBeat(2200)
  return (
    <Folder
      open={beat % 2 === 1}
      color="#ff5a36"
      size={1.35}
      closeOnOutsideClick={false}
      items={["lemon", "phone", "fish"].map((name) => ({
        image: photo(name),
        alt: "",
      }))}
    />
  )
}

function Scramble() {
  const beat = useBeat(2600)
  const words = ["Hello there", "Good taste", "Nice find"]
  return (
    <TextScramble
      key={beat}
      duration={1}
      className="font-mono text-[84px] leading-none font-medium tracking-[-.06em] whitespace-pre text-black"
    >
      {words[beat % words.length]}
    </TextScramble>
  )
}

const globe = {
  width: 800,
  height: 800,
  onRender: () => {},
  devicePixelRatio: 2,
  phi: 0,
  theta: 0.25,
  dark: 1,
  diffuse: 1.2,
  mapSamples: 20000,
  mapBrightness: 7,
  baseColor: [0.28, 0.28, 0.3] as [number, number, number],
  markerColor: [1, 0.42, 0.1] as [number, number, number],
  glowColor: [0.16, 0.16, 0.18] as [number, number, number],
  markers: [
    { location: [19.076, 72.8777], size: 0.08 },
    { location: [30.0444, 31.2357], size: 0.07 },
    { location: [39.9042, 116.4074], size: 0.08 },
    { location: [-23.5505, -46.6333], size: 0.09 },
    { location: [40.7128, -74.006], size: 0.09 },
    { location: [51.5072, -0.1276], size: 0.07 },
  ] as { location: [number, number]; size: number }[],
}

const bits = { library: "React Bits", dot: "#919dea" }
const magic = { library: "Magic UI", dot: "#c596db" }

/** In the order the app hangs them, by name. */
export const pieces: Piece[] = [
  {
    q: "image gallery",
    name: "CircularGallery",
    ...bits,
    ground: "#0a0a0a",
    show: () => (
      <CircularGallery
        items={[
          ["lemon", "Lemon"],
          ["chair", "Chair"],
          ["phone", "Phone"],
          ["fish", "Fish"],
          ["cup", "Cup"],
          ["ball", "Ball"],
          ["pear", "Pear"],
        ].map(([name, text]) => ({ image: photo(name), text }))}
        bend={2.4}
        autoScroll={0.6}
        font="600 28px Geist"
        borderRadius={0.05}
        itemSize={1.12}
        shadow={0}
        openOnClick={false}
        dpr={2}
      />
    ),
  },
  {
    q: "counting number",
    name: "Counting Number",
    library: "Animate UI",
    dot: "#8bbbe4",
    ground: "#2b46ff",
    show: () => <Counting />,
  },
  {
    q: "folder",
    name: "Folder",
    ...bits,
    ground: "#f3efe6",
    show: () => <Opening />,
  },
  {
    q: "globe",
    name: "Globe",
    ...magic,
    ground: "#0a0a0a",
    show: () => <Globe config={globe} className="-top-6 h-[600px] w-[600px]" />,
  },
  {
    q: "silk background",
    name: "Silk",
    ...bits,
    ground: "#e2452b",
    show: () => (
      <Silk
        color="#ff4a22"
        speed={4}
        scale={0.9}
        noiseIntensity={0.6}
        dpr={2}
      />
    ),
  },
  {
    q: "split flap board",
    name: "SplitFlapText",
    ...bits,
    ground: "#ffc42e",
    show: () => (
      <SplitFlapText
        words={["LOOK UP", "PICK ONE", "COPY IT"]}
        padTo={8}
        fontSize={74}
        gap={7}
        tileColor="#141414"
        textColor="#ffffff"
        cycleDelay={1500}
        flipsPerChar={6}
        charset="alpha"
      />
    ),
  },
  {
    q: "stack of cards",
    name: "Stack",
    ...bits,
    ground: "#e9e9ec",
    show: () => (
      <div className="h-[300px] w-[236px]">
        <Stack
          autoplay
          autoplayDelay={1500}
          spread={0.8}
          cards={["fish", "chair", "lemon", "ball", "phone"].map((name) => (
            <img
              key={name}
              src={photo(name)}
              alt=""
              className="size-full object-cover"
            />
          ))}
        />
      </div>
    ),
  },
  {
    q: "text scramble",
    name: "Text Scramble",
    library: "Motion Primitives",
    dot: "#7fc5b5",
    ground: "#b9f5d0",
    show: () => <Scramble />,
  },
  {
    q: "3d tilt card",
    name: "TiltedCard",
    ...bits,
    ground: "#0e4a38",
    show: () => (
      <TiltedCard
        imageSrc="/photos/chair-square.webp"
        altText=""
        containerHeight="448px"
        imageHeight="330px"
        imageWidth="330px"
        rotateAmplitude={16}
        floating
        showTooltip={false}
        flipOnClick={false}
        radius={22}
      />
    ),
  },
]
