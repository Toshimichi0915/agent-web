import { ExternalLinkIcon } from "lucide-react"
import * as React from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"

import { CopyButton } from "@/components/shared"
import { confirm } from "@/lib/store"
import { cn } from "@/lib/utils"

/** External links always ask before leaving the Console (agent output may contain attacker-chosen URLs). */
export async function openExternal(href: string) {
  let host = href
  try {
    host = new URL(href).host
  } catch {
    // keep raw value
  }
  const okd = await confirm({
    title: "Open external link?",
    description: (
      <>
        <p>
          You are about to leave hortus and open <span className="font-medium text-foreground">{host}</span>.
        </p>
        <p className="rounded-md bg-muted px-2 py-1.5 font-mono text-xs break-all text-foreground">{href}</p>
        <p>Links in agent output can come from untrusted content. Check the address before continuing.</p>
      </>
    ),
    confirmText: "Open link",
  })
  if (okd) window.open(href, "_blank", "noopener,noreferrer")
}

function nodeText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join("")
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) return nodeText(node.props.children)
  return ""
}

/** Renders markdown heading level `n` as a real heading `base + n - 1` levels deep, so agent text never outranks the page's own headings. */
function heading(n: number, base: number) {
  const Tag = `h${Math.min(6, base + n - 1)}` as "h2"
  return function MdHeading({ children: kids }: { children?: React.ReactNode }) {
    return <Tag data-md-h={n}>{kids}</Tag>
  }
}

export const Markdown = React.memo(function Markdown({ children, className, headingBase = 2 }: { children: string; className?: string; headingBase?: number }) {
  return (
    <div className={cn("md", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: heading(1, headingBase),
          h2: heading(2, headingBase),
          h3: heading(3, headingBase),
          h4: heading(4, headingBase),
          a({ href, children: kids }) {
            const external = !!href && /^https?:\/\//i.test(href)
            if (!external) return <a href={href}>{kids}</a>
            return (
              <a
                href={href}
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault()
                  void openExternal(href!)
                }}
              >
                {kids}
                <ExternalLinkIcon className="ml-0.5 inline size-3 align-[-1px] opacity-60" aria-label="(external link)" />
              </a>
            )
          },
          pre({ children: kids }) {
            return (
              <div className="group/code relative">
                <pre tabIndex={0}>{kids}</pre>
                <CopyButton
                  text={nodeText(kids)}
                  label="Copy code"
                  className="absolute top-1.5 right-1.5 bg-muted opacity-0 group-focus-within/code:opacity-100 group-hover/code:opacity-100 focus-visible:opacity-100"
                />
              </div>
            )
          },
          // Images in agent output are never auto-loaded: they could leak data through the URL.
          img({ src, alt }) {
            return (
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                [image blocked: {alt || (typeof src === "string" ? src : "untitled")}]
              </span>
            )
          },
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
})
