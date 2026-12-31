'use client';

import React, { useEffect, useState, useRef } from 'react';
import { GitBranch, Code2, Copy, Check, Eye } from 'lucide-react';

interface MermaidBlockProps {
  chart: string;
}

interface MermaidApi {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string, container?: HTMLElement) => Promise<{ svg: string }>;
}

interface MermaidWindow extends Window {
  mermaid?: MermaidApi;
}

let mermaidLoadingPromise: Promise<MermaidApi> | null = null;

function getMermaid(): Promise<MermaidApi> {
  if (typeof window === 'undefined') return Promise.reject('SSR');
  const win = window as MermaidWindow;
  if (win.mermaid) return Promise.resolve(win.mermaid);

  if (mermaidLoadingPromise) return mermaidLoadingPromise;

  mermaidLoadingPromise = new Promise((resolve, reject) => {
    const existing = document.getElementById('mermaid-cdn-script') as HTMLScriptElement | null;
    if (existing) {
      if (win.mermaid) {
        resolve(win.mermaid);
      } else {
        existing.addEventListener('load', () => {
          if (win.mermaid) resolve(win.mermaid);
          else reject(new Error('Mermaid failed to attach to window'));
        });
        existing.addEventListener('error', reject);
      }
      return;
    }

    const script = document.createElement('script');
    script.id = 'mermaid-cdn-script';
    // Pinned version; replace with bundled `mermaid` npm package when dependencies can be updated.
    script.src = 'https://cdn.jsdelivr.net/npm/mermaid@10.9.3/dist/mermaid.min.js';
    script.crossOrigin = 'anonymous';
    script.referrerPolicy = 'no-referrer';
    script.async = true;
    script.onload = () => {
      if (win.mermaid) {
        resolve(win.mermaid);
      } else {
        reject(new Error('Mermaid failed to attach to window'));
      }
    };
    script.onerror = (err) => reject(err);
    document.head.appendChild(script);
  });

  return mermaidLoadingPromise;
}

const BLOCKED_SVG_TAGS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'link',
  'meta',
]);

function sanitizeSvgMarkup(rawSvg: string): SVGElement | null {
  if (typeof window === 'undefined' || typeof DOMParser === 'undefined') return null;
  const doc = new DOMParser().parseFromString(rawSvg, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return null;
  const root = doc.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'svg') return null;

  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  const toRemove: Element[] = [];
  let current: Node | null = root;
  while (current) {
    if (current.nodeType === Node.ELEMENT_NODE) {
      const el = current as Element;
      if (BLOCKED_SVG_TAGS.has(el.tagName.toLowerCase())) {
        toRemove.push(el);
      } else {
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value.trim().toLowerCase();
          if (name.startsWith('on')) {
            el.removeAttribute(attr.name);
          } else if (
            (name === 'href' || name === 'xlink:href' || name === 'src') &&
            (val.startsWith('javascript:') || val.startsWith('data:') || val.startsWith('vbscript:'))
          ) {
            el.removeAttribute(attr.name);
          } else if (name === 'style' && /(expression\s*\(|javascript:|url\s*\(\s*['"]?\s*(?!#))/i.test(attr.value)) {
            el.removeAttribute(attr.name);
          }
        }
      }
    }
    current = walker.nextNode();
  }
  for (const el of toRemove) el.remove();
  return root as unknown as SVGElement;
}

export function MermaidBlock({ chart }: MermaidBlockProps) {
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'diagram' | 'source'>('diagram');
  const [copied, setCopied] = useState(false);
  const svgContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let isMounted = true;
    let renderContainer: HTMLDivElement | null = null;

    getMermaid()
      .then(async (mermaid) => {
        const isDark = document.documentElement.classList.contains('dark');
        mermaid.initialize({
          startOnLoad: false,
          suppressErrorRendering: true,
          theme: isDark ? 'dark' : 'default',
          securityLevel: 'strict',
          fontFamily: 'ui-sans-serif, system-ui, sans-serif',
          themeVariables: isDark
            ? {
                primaryColor: '#7c3aed',
                primaryTextColor: '#f8fafc',
                primaryBorderColor: '#a78bfa',
                lineColor: '#94a3b8',
                secondaryColor: '#1e293b',
                tertiaryColor: '#0f172a',
              }
            : {
                primaryColor: '#8b5cf6',
                primaryTextColor: '#0f172a',
                primaryBorderColor: '#7c3aed',
                lineColor: '#64748b',
                secondaryColor: '#f1f5f9',
                tertiaryColor: '#ffffff',
              },
        });

        try {
          // Clean and defensively sanitize chart input
          let cleanChart = chart.trim();

          // Normalize invalid sequence arrows in flowcharts
          if (/^(flowchart|graph)\s+/m.test(cleanChart)) {
            cleanChart = cleanChart
              .replace(/-->>/g, '-->')
              .replace(/<<--/g, '<--')
              .replace(/-{1,}\.{2,}>/g, '-.->');
          }

          // Normalize quotes inside pipe labels: |"text"| -> |text|
          cleanChart = cleanChart
            .replace(/\|"([^"]+)"\|/g, '|$1|')
            .replace(/\|'([^']+)'\|/g, '|$1|');

          const renderId = `mermaid-${Math.random().toString(36).substring(2, 9)}-${Date.now()}`;
          
          if (typeof document !== 'undefined') {
            renderContainer = document.createElement('div');
            renderContainer.id = `container-${renderId}`;
            // IMPORTANT: Do NOT use display: none! display: none prevents SVG font metrics and bounding box computation.
            // Using offscreen fixed positioning allows the browser to layout and measure elements accurately without flickering.
            renderContainer.style.position = 'fixed';
            renderContainer.style.left = '-99999px';
            renderContainer.style.top = '-99999px';
            renderContainer.style.width = '1200px';
            renderContainer.style.height = '800px';
            renderContainer.style.opacity = '0';
            renderContainer.style.pointerEvents = 'none';
            document.body.appendChild(renderContainer);
          }

          const { svg: renderedSvg } = await mermaid.render(renderId, cleanChart, renderContainer || undefined);
          
          if (isMounted) {
            setSvg(renderedSvg);
            setError(null);
          }
        } catch (renderErr: unknown) {
          if (isMounted) {
            const rawMsg = renderErr instanceof Error ? renderErr.message : '';
            const friendlyMsg = rawMsg.includes('firstChild') || rawMsg.includes('null')
              ? 'Flowchart syntax parsing error'
              : rawMsg || 'Diagram syntax parse error';
            setError(friendlyMsg);
          }
        } finally {
          if (renderContainer && renderContainer.parentNode) {
            try {
              renderContainer.parentNode.removeChild(renderContainer);
            } catch {
              // ignore
            }
          }
        }
      })
      .catch(() => {
        if (isMounted) {
          setError('Unable to load diagram rendering engine (offline mode)');
        }
      });

    return () => {
      isMounted = false;
      if (renderContainer && renderContainer.parentNode) {
        try {
          renderContainer.parentNode.removeChild(renderContainer);
        } catch {
          // ignore
        }
      }
    };
  }, [chart]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(chart);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  const showDiagram = activeTab === 'diagram' && svg && !error;

  useEffect(() => {
    const host = svgContainerRef.current;
    if (!host) return;
    host.replaceChildren();
    if (!showDiagram || !svg) return;
    const sanitized = sanitizeSvgMarkup(svg);
    if (sanitized) {
      host.appendChild(document.importNode(sanitized, true));
    }
  }, [showDiagram, svg]);

  return (
    <div className="my-6 rounded-xl overflow-hidden border border-border bg-card shadow-sm dark:shadow-xl text-left transition-colors">
      {/* Editor Header Bar */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-muted/70 dark:bg-[#121520] border-b border-border select-none transition-colors flex-wrap gap-2">
        <div className="flex items-center gap-3">
          {/* Mac-style traffic dots */}
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80 inline-block" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500/80 inline-block" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80 inline-block" />
          </div>
          <span className="h-3 w-px bg-border" />
          <div className="flex items-center gap-1.5 text-purple-600 dark:text-purple-400 font-mono text-[11px] font-semibold uppercase tracking-wider">
            <GitBranch className="w-3.5 h-3.5" />
            <span>Architecture Flowchart</span>
          </div>
        </div>

        {/* View Mode Toggle & Copy */}
        <div className="flex items-center gap-2">
          <div className="flex items-center bg-background/80 rounded-lg p-0.5 border border-border text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('diagram')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${
                activeTab === 'diagram'
                  ? 'bg-purple-600 text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Eye className="w-3 h-3" />
              <span>Diagram</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('source')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${
                activeTab === 'source'
                  ? 'bg-purple-600 text-white shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Code2 className="w-3 h-3" />
              <span>Source</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-muted-foreground hover:text-foreground bg-background hover:bg-muted border border-border transition-all cursor-pointer"
            title="Copy flowchart definition"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-500" />
                <span className="text-emerald-500 font-semibold">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Body */}
      {showDiagram ? (
        <div className="p-4 sm:p-8 bg-card flex justify-center items-center overflow-x-auto min-h-[220px]">
          <div
            ref={svgContainerRef}
            className="mermaid-svg-container max-w-full [&>svg]:max-w-full [&>svg]:h-auto"
          />
        </div>
      ) : (
        <div className="relative">
          <pre className="p-4 overflow-x-auto bg-[#0d1117] text-slate-200 text-xs sm:text-[13px] font-mono leading-relaxed">
            <code>{chart.trim()}</code>
          </pre>
          {error && activeTab === 'diagram' && (
            <div className="px-4 py-2 bg-amber-500/10 border-t border-amber-500/20 text-amber-600 dark:text-amber-400 text-xs flex items-center justify-between">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setActiveTab('source')}
                className="underline font-bold"
              >
                View Source
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

