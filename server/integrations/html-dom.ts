import { selectAll } from "css-select";
import { Text, type AnyNode, type Document, type Element } from "domhandler";
import { appendChild, getText, removeElement, replaceElement } from "domutils";
import { parseDocument } from "htmlparser2";

export function parseHtmlDocument(source: string, xmlMode = false): Document {
  return parseDocument(source, { xmlMode });
}

export function selectHtml(selector: string, context: AnyNode | AnyNode[]): Element[] {
  return selectAll(selector, context);
}

export function htmlText(node: AnyNode | AnyNode[]): string {
  return getText(node);
}

export function removeHtmlNode(node: Element): void {
  removeElement(node);
}

export function appendHtmlText(node: Element, text: string): void {
  appendChild(node, new Text(text));
}

export function replaceHtmlNodeWithText(node: Element, text: string): void {
  replaceElement(node, new Text(text));
}

export function htmlAttribute(node: Element, name: string): string | undefined {
  return node.attribs[name];
}
