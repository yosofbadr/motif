import { useEffect, useRef, useState } from "react"
import { CheckIcon, CopyIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { product } from "@/lib/product"

/** Copies what the visitor has to paste, and shows the steps beside the button. */
export function InstallButton() {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<"" | "copied" | "failed">("")
  const [side, setSide] = useState<"bottom" | "top">("bottom")
  const button = useRef<HTMLButtonElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const code = useRef<HTMLElement>(null)
  const timer = useRef(0)

  // Under the button where it fits. On the stage the button sits at the foot of the screen, so above it.
  function place() {
    const bottom = button.current?.getBoundingClientRect().bottom ?? 0
    setSide(window.innerHeight - bottom > 360 ? "bottom" : "top")
  }

  async function copy() {
    window.clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(product.copy)
      setResult("copied")
    } catch {
      setResult("failed")
    }
    timer.current = window.setTimeout(() => setResult(""), 4000)
  }

  useEffect(() => {
    if (open && result === "failed" && code.current)
      getSelection()?.selectAllChildren(code.current)
  }, [open, result])

  const mac =
    typeof navigator !== "undefined" && /Mac/.test(navigator.userAgent)
  const said = {
    "": "",
    copied: "Copied",
    failed: mac ? "Press ⌘C" : "Press Ctrl+C",
  }[result]

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) return
        place()
        void copy()
      }}
      onOpenChangeComplete={(now) => {
        if (now) card.current?.scrollIntoView({ block: "nearest" })
      }}
    >
      <PopoverTrigger
        ref={button}
        render={
          <Button
            data-umami-event="Install"
            className="h-14 rounded-xl px-6 text-lg font-semibold"
          />
        }
      >
        Install {product.name}
      </PopoverTrigger>
      <span role="status" className="sr-only">
        {said}
      </span>
      <PopoverContent
        ref={card}
        side={side}
        collisionAvoidance={{ side: "none" }}
        align="end"
        sideOffset={14}
        aria-label={`Install ${product.name}`}
        className="w-[min(430px,calc(100vw-32px))] scroll-m-4 gap-4 rounded-2xl p-3.5 text-[17px] leading-snug shadow-2xl motion-reduce:animate-none"
      >
        <button
          type="button"
          onClick={copy}
          data-umami-event="Copy Install Command"
          aria-label={`Copy ${product.copy}`}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg bg-popover-foreground px-3.5 py-3 text-popover"
        >
          <code ref={code} className="mr-auto truncate select-text">
            {product.copy}
          </code>
          <span className="text-[15px] whitespace-nowrap">{said}</span>
          {result === "copied" ? (
            <CheckIcon className="size-5" />
          ) : (
            <CopyIcon className="size-5" />
          )}
        </button>
        <ol className="grid list-decimal gap-2 pr-2.5 pb-1 pl-8 marker:font-semibold">
          {product.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="px-2 pb-1">
          Want the Mac app too?{" "}
          <a href={product.app} className="underline underline-offset-4">
            Build it from GitHub
          </a>
        </p>
      </PopoverContent>
    </Popover>
  )
}
