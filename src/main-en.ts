import "./styles.css";
import { App } from "./ui/app.ts";
import { initChrome } from "./ui/chrome.ts";
import { en } from "./ui/locale-en.ts";

initChrome();
new App(en).init();
