"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Code2, Download, Image as ImageIcon } from "lucide-react";

interface MermaidVisualNoteProps {
  chart: string;
}

let mermaidInitialized = false;

export function MermaidVisualNote({ chart }: MermaidVisualNoteProps) {
  const uniqueId = useId().replace(/[:]/g, "_");
  const [svgHtml, setSvgHtml] = useState<string>("");
  const [renderError, setRenderError] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [exporting, setExporting] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        if (!mermaidInitialized) {
          mermaid.initialize({
            startOnLoad: false,
            theme: "dark",
            securityLevel: "strict",
            themeVariables: {
              darkMode: true,
              background: "#161614",
              primaryColor: "#242420",
              primaryTextColor: "#ECEAE4",
              primaryBorderColor: "#5A5850",
              lineColor: "#8C897E",
              secondaryColor: "#1C1C19",
              tertiaryColor: "#141412",
            },
          });
          mermaidInitialized = true;
        }

        const { svg } = await mermaid.render(`mmd_${uniqueId}`, chart.trim());
        if (!cancelled) {
          setSvgHtml(svg);
          setRenderError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error ? err.message : "Unable to render diagram"
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [chart, uniqueId]);

  const handleDownloadPng = async () => {
    const svgEl = containerRef.current?.querySelector("svg");
    if (!svgEl) return;
    setExporting(true);

    try {
      const cloned = svgEl.cloneNode(true) as SVGSVGElement;
      const bbox = svgEl.getBoundingClientRect();
      const width = Math.max(600, Math.ceil(bbox.width));
      const height = Math.max(300, Math.ceil(bbox.height));

      cloned.setAttribute("width", String(width));
      cloned.setAttribute("height", String(height));
      cloned.setAttribute("xmlns", "http://www.w3.org/2000/svg");

      const svgData = new XMLSerializer().serializeToString(cloned);
      const svgBlob = new Blob([svgData], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(svgBlob);

      const img = new Image();
      img.onload = () => {
        const scale = 2;
        const pad = 32;
        const canvas = document.createElement("canvas");
        canvas.width = (width + pad * 2) * scale;
        canvas.height = (height + pad * 2) * scale;

        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.scale(scale, scale);
          ctx.fillStyle = "#161614";
          ctx.fillRect(0, 0, width + pad * 2, height + pad * 2);
          ctx.drawImage(img, pad, pad, width, height);

          canvas.toBlob((pngBlob) => {
            if (pngBlob) {
              const dlUrl = URL.createObjectURL(pngBlob);
              const a = document.createElement("a");
              a.href = dlUrl;
              a.download = `study-visual-note-${Date.now()}.png`;
              a.click();
              URL.revokeObjectURL(dlUrl);
            }
            URL.revokeObjectURL(url);
            setExporting(false);
          }, "image/png");
        } else {
          URL.revokeObjectURL(url);
          setExporting(false);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        setExporting(false);
      };
      img.src = url;
    } catch {
      setExporting(false);
    }
  };

  if (renderError) {
    return (
      <pre className="my-2 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#161614] p-3 text-xs text-[#C7C4BA]">
        <code>{chart}</code>
      </pre>
    );
  }

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-white/[0.09] bg-[#161614]">
      <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#1B1B18] px-3.5 py-2 text-[11px] text-[#A3A096]">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#ECEAE4]">
          <ImageIcon className="h-3.5 w-3.5 text-[#C97856]" />
          Visual Study Note
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowCode((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#161614] px-2 py-1 text-[#B8B4A9] transition hover:border-white/[0.16] hover:text-[#ECEAE4]"
          >
            <Code2 className="h-3 w-3" />
            {showCode ? "Diagram" : "Code"}
          </button>
          {svgHtml && (
            <button
              type="button"
              disabled={exporting}
              onClick={handleDownloadPng}
              className="inline-flex items-center gap-1 rounded-md bg-[#ECEAE4] px-2.5 py-1 font-medium text-[#141413] transition hover:bg-white disabled:opacity-50"
            >
              <Download className="h-3 w-3" />
              {exporting ? "Exporting..." : "Download PNG"}
            </button>
          )}
        </div>
      </div>

      {showCode ? (
        <pre className="overflow-x-auto p-3.5 text-xs text-[#C7C4BA]">
          <code>{chart}</code>
        </pre>
      ) : (
        <div
          ref={containerRef}
          className="overflow-x-auto p-4 [&_svg]:mx-auto [&_svg]:max-w-full"
          dangerouslySetInnerHTML={{ __html: svgHtml }}
        />
      )}
    </div>
  );
}
