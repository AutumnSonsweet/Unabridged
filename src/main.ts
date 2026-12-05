import "./styles.css";
import { App } from "./ui/app.ts";
import { initChrome } from "./ui/chrome.ts";
import { zh } from "./ui/locale-zh.ts";

initChrome();
new App(zh).init();
