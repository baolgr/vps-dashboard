import { useLayoutEffect, useRef } from "preact/hooks";
import { release } from "../app/glide";
import { isCalm } from "../app/still";
import { isNight } from "../app/theme";
import { drawCity, stageHeight, type CityData, type Focus } from "./city";

/** The city behind the title. It is drawn again only when one of its lights changes. */
export function Stage({ focus, data }: { focus: Focus; data: CityData }) {
  const stage = useRef<HTMLDivElement>(null);
  const drawn = useRef("");

  useLayoutEffect(() => {
    const box = stage.current;
    if (!box) return;
    const update = () => {
      // A tab that is not shown yet has no size. The observer calls again when it gets one.
      if (!box.clientWidth || !box.clientHeight) return;
      const lights = isCalm() ? { ...data, running: 0 } : data;
      const size = [box.clientWidth, box.clientHeight, devicePixelRatio];
      const picture = JSON.stringify([lights, focus, isNight(), size]);
      const old = box.querySelector(".in:not(.was)");
      if (old && picture === drawn.current) return;
      if (old) release(old);
      drawn.current = picture;
      drawCity(box, isNight(), focus, lights);
    };
    update();
    let timer = 0;
    const resized = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(update, 100);
    });
    resized.observe(box);
    return () => {
      clearTimeout(timer);
      resized.disconnect();
    };
  });

  useLayoutEffect(() => {
    const box = stage.current;
    return () => {
      for (const city of box?.querySelectorAll(".in") ?? []) release(city);
    };
  }, []);

  return <div class="sc" data-focus={focus ?? ""} ref={stage} />;
}

/** The room of the city, under the title. */
export const StageRoom = ({ focus }: { focus: Focus }) => (
  <div style={`height:${stageHeight(focus)}px`} />
);
