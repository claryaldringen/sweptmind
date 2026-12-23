// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act } from "react";
import { LocaleProvider } from "../locale-provider";
import { useTranslations } from "@/lib/i18n";
import { dictionaries } from "@/lib/i18n/dictionaries";

const KEY = "common.loading";

function Probe() {
  const { t, locale } = useTranslations();
  return (
    <p data-testid="probe" data-locale={locale}>
      {t(KEY)}
    </p>
  );
}

const seen: string[] = [];
function RecordingProbe() {
  const { t } = useTranslations();
  seen.push(t(KEY));
  return <Probe />;
}

beforeEach(() => {
  localStorage.clear();
  document.cookie = "sweptmind-locale=; max-age=0; path=/";
  seen.length = 0;
});

afterEach(cleanup);

describe("LocaleProvider", () => {
  it("první render má texty ze slovníku od serveru, žádné klíče", () => {
    localStorage.setItem("sweptmind-locale", "cs");
    render(
      <LocaleProvider initialLocale="cs" initialDictionary={dictionaries.cs}>
        <Probe />
      </LocaleProvider>,
    );

    expect(screen.getByTestId("probe").textContent).toBe(dictionaries.cs.common.loading);
  });

  it("server vyrenderuje jazyk požadavku a hydratace ho převezme beze změny", async () => {
    localStorage.setItem("sweptmind-locale", "de");
    const ui = (
      <LocaleProvider initialLocale="de" initialDictionary={dictionaries.de}>
        <RecordingProbe />
      </LocaleProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(ui);
    expect(container.textContent).toBe(dictionaries.de.common.loading);
    document.body.appendChild(container);
    seen.length = 0;

    const errors: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, ui, { onRecoverableError: (e) => errors.push(e) });
    });

    expect(errors).toEqual([]);
    expect(new Set(seen)).toEqual(new Set([dictionaries.de.common.loading]));
    act(() => root.unmount());
    container.remove();
  });

  it("jiný uložený jazyk se dotáhne po načtení; do té doby zůstává původní text, ne klíč", async () => {
    localStorage.setItem("sweptmind-locale", "de");
    render(
      <LocaleProvider initialLocale="en" initialDictionary={dictionaries.en}>
        <RecordingProbe />
      </LocaleProvider>,
    );

    expect(screen.getByTestId("probe").textContent).toBe(dictionaries.en.common.loading);

    await waitFor(() =>
      expect(screen.getByTestId("probe").textContent).toBe(dictionaries.de.common.loading),
    );
    expect(screen.getByTestId("probe").getAttribute("data-locale")).toBe("de");
    expect(seen).not.toContain(KEY);
    expect(document.documentElement.lang).toBe("de");
    // The server learns the choice, so the next page arrives in German straight away
    expect(document.cookie).toContain("sweptmind-locale=de");
  });
});
