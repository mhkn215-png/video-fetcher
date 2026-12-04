(() => {
  const form = document.getElementById("form");
  const input = document.getElementById("url");
  const go = document.getElementById("go");
  const statusEl = document.getElementById("status");
  const result = document.getElementById("result");

  const setStatus = (kind, text) => {
    statusEl.className = kind || "";
    statusEl.textContent = "";
    if (kind === "loading") {
      const s = document.createElement("span");
      s.className = "spinner";
      statusEl.append(s);
    }
    if (text) statusEl.append(document.createTextNode(text));
  };

  const el = (tag, props = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
  };

  const fmtSize = (b) => (b ? (b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB") : "גודל לא ידוע");

  function render(d) {
    result.replaceChildren();
    const body = el("div", { className: "body" }, el("h2", { textContent: d.title }));
    if (d.source === "youtube") {
      result.append(el("iframe", { src: d.embedUrl, title: d.title, allowFullscreen: true, loading: "lazy",
        allow: "accelerometer; encrypted-media; picture-in-picture" }));
      body.append(
        el("p", { className: "meta", textContent: d.author }),
        el("p", { className: "meta", textContent: "רישיון: " + d.license + (d.durationSeconds ? ` · משך: ${Math.floor(d.durationSeconds / 60)}:${String(d.durationSeconds % 60).padStart(2, "0")}` : "") }),
        el("p", { className: "warn", textContent: d.reason }),
        el("div", { className: "actions" }, ...d.options.map((o) => el("a", { className: "btn secondary", href: o.url, target: "_blank", rel: "noopener noreferrer", textContent: o.label })))
      );
    } else {
      if (d.contentType.startsWith("video/")) {
        result.append(el("video", { src: d.downloadUrl, controls: true, preload: "none" }));
      }
      const dl = el("a", { className: "btn", href: d.downloadUrl, download: "", textContent: "הורדת הקובץ" });
      dl.addEventListener("click", async (ev) => {
        // Small/medium files: download with live progress. Large/unknown sizes: native browser download.
        if (!d.size || d.size > 200 * 1048576) return setStatus("loading", "הבקשה נשלחה לדפדפן. ההורדה תופיע בתיקיית ההורדות.");
        ev.preventDefault();
        if (dl.dataset.busy) return;
        dl.dataset.busy = "1";
        try {
          const res = await fetch(d.downloadUrl);
          if (!res.ok) { let m = "ההורדה נכשלה."; try { m = (await res.json()).error.message; } catch {} throw new Error(m); }
          const reader = res.body.getReader();
          const chunks = []; let got = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value); got += value.length;
            setStatus("loading", `מוריד… ${Math.min(100, Math.round((got / d.size) * 100))}%`);
          }
          const a = el("a", { href: URL.createObjectURL(new Blob(chunks, { type: d.contentType })), download: d.title });
          document.body.append(a); a.click(); a.remove();
          setStatus("success", "ההורדה הושלמה. הקובץ נשמר בתיקיית ההורדות.");
        } catch (err) {
          setStatus("error", err.message || "ההורדה נכשלה.");
        } finally {
          delete dl.dataset.busy;
        }
      });
      body.append(
        el("p", { className: "meta", textContent: `${d.author} · ${d.contentType} · ${fmtSize(d.size)}` }),
        el("div", { className: "actions" }, dl)
      );
    }
    result.append(body);
    result.hidden = false;
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const value = input.value.trim();
    result.hidden = true;
    if (!value) return setStatus("error", "יש להדביק קישור.");
    try { if (new URL(value).protocol !== "https:") throw 0; } catch { return setStatus("error", "הקישור חייב להיות כתובת https תקינה."); }

    go.disabled = true;
    setStatus("loading", "בודק את הקישור…");
    try {
      const res = await fetch("/api/info?url=" + encodeURIComponent(value));
      let data;
      try { data = await res.json(); } catch { throw new Error("תשובה לא תקינה מהשרת."); }
      if (!res.ok || !data.ok) throw new Error(data?.error?.message || "הבקשה נכשלה.");
      render(data);
      setStatus(data.downloadable ? "success" : "", data.downloadable ? "הקובץ זמין להורדה." : "");
    } catch (err) {
      setStatus("error", err.message || "שגיאת רשת. בדקו את החיבור ונסו שוב.");
    } finally {
      go.disabled = false;
    }
  });
})();
