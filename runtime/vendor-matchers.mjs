// The DOM matchers of vitest 5.1.2 (packages/browser/src/client/tester/expect), types removed. MIT licence.
// Most come from jest-dom: Copyright (c) 2017 Kent C. Dodds, MIT licence. See THIRD-PARTY.md.
import { beginAriaCaches, cssEscape, endAriaCaches, getAriaChecked, getAriaCheckedRoles, getAriaDisabled, getAriaRole, getElementAccessibleDescription, getElementAccessibleErrorMessage, getElementAccessibleName, isElementVisible as isElementVisible$1 } from "./vendor-ivya.mjs";
import { Locator, server } from "./page-locators.mjs";

// \0rolldown/runtime.js
var __defProp = Object.defineProperty;
var __name = (target, value, onlyDefault, desc) => onlyDefault && (desc = __getOwnPropDesc(target, "name")) && typeof desc.value != "string" ? target : __defProp(target, "name", {
	value,
	configurable: true
});
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;

__name(isSubset$1, "isSubset");
// ../vitest-src/packages/browser/src/client/tester/expect/utils.ts
function queryElementFromUserInput(elementOrLocator, matcherFn, context) {
	if (elementOrLocator instanceof Locator) elementOrLocator = elementOrLocator.query();
	if (elementOrLocator == null) return null;
	return getElementFromUserInput(elementOrLocator, matcherFn, context);
}
function getElementFromUserInput(elementOrLocator, matcherFn, context) {
	if (elementOrLocator instanceof Locator) elementOrLocator = elementOrLocator.element();
	const defaultView = elementOrLocator?.ownerDocument?.defaultView || window;
	if (elementOrLocator instanceof defaultView.HTMLElement || elementOrLocator instanceof defaultView.SVGElement) return elementOrLocator;
	throw new UserInputElementTypeError(elementOrLocator, matcherFn, context);
}
function getNodeFromUserInput(elementOrLocator, matcherFn, context) {
	if (elementOrLocator instanceof Locator) elementOrLocator = elementOrLocator.element();
	const defaultView = elementOrLocator.ownerDocument?.defaultView || window;
	if (elementOrLocator instanceof defaultView.Node) return elementOrLocator;
	throw new UserInputNodeTypeError(elementOrLocator, matcherFn, context);
}
function getMessage(context, matcher, expectedLabel, expectedValue, receivedLabel, receivedValue) {
	return [
		`${matcher}\n`,
		`${expectedLabel}:\n${context.utils.EXPECTED_COLOR(redent(display(context, expectedValue), 2))}`,
		`${receivedLabel}:\n${context.utils.RECEIVED_COLOR(redent(display(context, receivedValue), 2))}`
	].join("\n");
}
function redent(string, count) {
	return indentString(stripIndent(string), count);
}
function indentString(string, count) {
	return string.replace(/^(?!\s*$)/gm, " ".repeat(count));
}
function minIndent(string) {
	const match = string.match(/^[ \t]*(?=\S)/gm);
	if (!match) return 0;
	return match.reduce((r, a) => Math.min(r, a.length), 1e400);
}
function stripIndent(string) {
	const indent = minIndent(string);
	if (indent === 0) return string;
	const regex = new RegExp(`^[ \\t]{${indent}}`, "gm");
	return string.replace(regex, "");
}
function display(context, value) {
	return typeof value === "string" ? value : context.utils.stringify(value);
}
function toSentence(array, { wordConnector = ", ", lastWordConnector = " and " } = {}) {
	return [array.slice(0, -1).join(wordConnector), array.at(-1)].join(array.length > 1 ? lastWordConnector : "");
}
var GenericTypeError = class extends Error {
	constructor(expectedString, received, matcherFn, context) {
		super();
		if (Error.captureStackTrace) Error.captureStackTrace(this, matcherFn);
		let withType = "";
		try {
			withType = context.utils.printWithType("Received", received, context.utils.printReceived);
		} catch {}
		this.message = [
			context.utils.matcherHint(`${context.isNot ? ".not" : ""}.${matcherFn.name}`, "received", ""),
			"",
			`${context.utils.RECEIVED_COLOR("received")} value must ${expectedString} or a Locator that returns ${expectedString}.`,
			withType
		].join("\n");
	}
};
var UserInputElementTypeError = class extends GenericTypeError {
	constructor(element, matcherFn, context) {
		super("an HTMLElement or an SVGElement", element, matcherFn, context);
	}
};
var UserInputNodeTypeError = class extends GenericTypeError {
	constructor(element, matcherFn, context) {
		super("a Node", element, matcherFn, context);
	}
};
function getTag(element) {
	if (element instanceof HTMLFormElement) return "FORM";
	return element.tagName.toUpperCase();
}
function isInputElement(element) {
	return getTag(element) === "INPUT";
}
function getSingleElementValue(element) {
	if (!element) return;
	switch (getTag(element)) {
		case "INPUT": return getInputValue(element);
		case "SELECT": return getSelectValue(element);
		default: return element.value ?? getAccessibleValue(element);
	}
}
function getSelectValue({ multiple, options }) {
	const selectedOptions = [...options].filter((option) => option.selected);
	if (multiple) return Array.from(selectedOptions, (opt) => opt.value);
	/* istanbul ignore if */
	if (selectedOptions.length === 0) return;
	return selectedOptions[0].value;
}
function getInputValue(inputElement) {
	switch (inputElement.type) {
		case "number": return inputElement.value === "" ? null : Number(inputElement.value);
		case "checkbox": return inputElement.checked;
		default: return inputElement.value;
	}
}
const rolesSupportingValues = [
	"meter",
	"progressbar",
	"slider",
	"spinbutton"
];
function getAccessibleValue(element) {
	if (!rolesSupportingValues.includes(element.getAttribute("role") || "")) return;
	return Number(element.getAttribute("aria-valuenow"));
}
function normalize(text) {
	return text.replace(/\s+/g, " ").trim();
}
function matches(textToMatch, matcher) {
	if (matcher instanceof RegExp) return matcher.test(textToMatch);
	else return textToMatch.includes(String(matcher));
}
function arrayAsSetComparison(a, b) {
	if (Array.isArray(a) && Array.isArray(b)) {
		const setB = new Set(b);
		for (const item of new Set(a)) if (!setB.has(item)) return false;
		return true;
	}
}

// ../vitest-src/packages/browser/src/client/tester/expect/toBeChecked.ts
const supportedRoles = getAriaCheckedRoles();
function toBeChecked(actual) {
	const htmlElement = getElementFromUserInput(actual, toBeChecked, this);
	const isValidInput = () => {
		return isInputElement(htmlElement) && ["checkbox", "radio"].includes(htmlElement.type);
	};
	const isValidAriaElement = () => {
		return supportedRoles.includes(getAriaRole(htmlElement) || "") && ["true", "false"].includes(htmlElement.getAttribute("aria-checked") || "");
	};
	if (!isValidInput() && !isValidAriaElement()) return {
		pass: false,
		message: () => `only inputs with type="checkbox" or type="radio" or elements with ${supportedRolesSentence()} and a valid aria-checked attribute can be used with .toBeChecked(). Use .toHaveValue() instead`
	};
	const isChecked = getAriaChecked(htmlElement) === true;
	return {
		pass: isChecked,
		message: () => {
			const is = isChecked ? "is" : "is not";
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeChecked`, "element", ""),
				"",
				`Received element ${is} checked:`,
				`  ${this.utils.printReceived(htmlElement.cloneNode(false))}`
			].join("\n");
		}
	};
}
function supportedRolesSentence() {
	return toSentence(supportedRoles.map((role) => `role="${role}"`), { lastWordConnector: " or " });
}

// ../vitest-src/packages/browser/src/client/tester/expect/toBeEmptyDOMElement.ts
function toBeEmptyDOMElement(actual) {
	const htmlElement = getElementFromUserInput(actual, toBeEmptyDOMElement, this);
	return {
		pass: isEmptyElement(htmlElement),
		message: () => {
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeEmptyDOMElement`, "element", ""),
				"",
				"Received:",
				`  ${this.utils.printReceived(htmlElement.innerHTML)}`
			].join("\n");
		}
	};
}
function isEmptyElement(element) {
	return [...element.childNodes].filter((node) => node.nodeType !== Node.COMMENT_NODE).length === 0;
}

// ../vitest-src/packages/browser/src/client/tester/expect/toBeEnabled.ts
function toBeDisabled(actual) {
	const htmlElement = getElementFromUserInput(actual, toBeDisabled, this);
	const isDisabled = isElementDisabled(htmlElement);
	return {
		pass: isDisabled,
		message: () => {
			const is = isDisabled ? "is" : "is not";
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeDisabled`, "element", ""),
				"",
				`Received element ${is} disabled:`,
				`  ${this.utils.printReceived(htmlElement.cloneNode(false))}`
			].join("\n");
		}
	};
}
function toBeEnabled(actual) {
	const htmlElement = getElementFromUserInput(actual, toBeEnabled, this);
	const isDisabled = isElementDisabled(htmlElement);
	return {
		pass: !isDisabled,
		message: () => {
			const is = !isDisabled ? "is" : "is not";
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeEnabled`, "element", ""),
				"",
				`Received element ${is} enabled:`,
				`  ${this.utils.printReceived(htmlElement.cloneNode(false))}`
			].join("\n");
		}
	};
}
function isElementDisabled(element) {
	if (getTag(element).includes("-")) return element.hasAttribute("disabled");
	return getAriaDisabled(element);
}

// ../vitest-src/packages/browser/src/client/tester/expect/toBeInTheDocument.ts
function toBeInTheDocument(actual) {
	let htmlElement = null;
	if (actual !== null || !this.isNot) htmlElement = queryElementFromUserInput(actual, toBeInTheDocument, this);
	const pass = htmlElement === null ? false : htmlElement.ownerDocument === htmlElement.getRootNode({ composed: true });
	const errorFound = () => {
		return `expected document not to contain element, found ${this.utils.stringify(htmlElement?.cloneNode(true))} instead`;
	};
	const errorNotFound = () => {
		return `element could not be found in the document`;
	};
	return {
		pass,
		message: () => {
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeInTheDocument`, "element", ""),
				"",
				this.utils.RECEIVED_COLOR(this.isNot ? errorFound() : errorNotFound())
			].join("\n");
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toBeInvalid.ts
const FORM_TAGS$1 = [
	"FORM",
	"INPUT",
	"SELECT",
	"TEXTAREA"
];
function isElementHavingAriaInvalid(element) {
	return element.hasAttribute("aria-invalid") && element.getAttribute("aria-invalid") !== "false";
}
function isSupportsValidityMethod(element) {
	return FORM_TAGS$1.includes(getTag(element));
}
function isElementInvalid(element) {
	const isHaveAriaInvalid = isElementHavingAriaInvalid(element);
	if (isSupportsValidityMethod(element)) return isHaveAriaInvalid || !element.checkValidity();
	else return isHaveAriaInvalid;
}
function toBeInvalid(element) {
	const htmlElement = getElementFromUserInput(element, toBeInvalid, this);
	const isInvalid = isElementInvalid(htmlElement);
	return {
		pass: isInvalid,
		message: () => {
			const is = isInvalid ? "is" : "is not";
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeInvalid`, "element", ""),
				"",
				`Received element ${is} currently invalid:`,
				`  ${this.utils.printReceived(htmlElement.cloneNode(false))}`
			].join("\n");
		}
	};
}
function toBeValid(element) {
	const htmlElement = getElementFromUserInput(element, toBeInvalid, this);
	const isValid = !isElementInvalid(htmlElement);
	return {
		pass: isValid,
		message: () => {
			const is = isValid ? "is" : "is not";
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeValid`, "element", ""),
				"",
				`Received element ${is} currently valid:`,
				`  ${this.utils.printReceived(htmlElement.cloneNode(false))}`
			].join("\n");
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toBeInViewport.ts
function toBeInViewport(actual, options) {
	const htmlElement = getElementFromUserInput(actual, toBeInViewport, this);
	const expectedRatio = options?.ratio ?? 0;
	return getViewportIntersection(htmlElement, expectedRatio).then(({ pass, ratio }) => {
		return {
			pass,
			message: () => {
				const is = pass ? "is" : "is not";
				const ratioText = expectedRatio > 0 ? ` with ratio ${expectedRatio}` : "";
				const actualRatioText = ratio !== void 0 ? ` (actual ratio: ${ratio.toFixed(3)})` : "";
				return [
					this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeInViewport`, "element", ""),
					"",
					`Received element ${is} in viewport${ratioText}${actualRatioText}:`,
					`  ${this.utils.printReceived(htmlElement.cloneNode(false))}`
				].join("\n");
			}
		};
	});
}
async function getViewportIntersection(element, expectedRatio) {
	const intersectionRatio = await new Promise((resolve) => {
		const observer = new IntersectionObserver((entries) => {
			if (entries.length > 0) resolve(entries[0].intersectionRatio);
			else resolve(0);
			observer.disconnect();
		});
		observer.observe(element);
		requestAnimationFrame(() => {});
	});
	return {
		pass: intersectionRatio > 0 && intersectionRatio > expectedRatio - 1e-9,
		ratio: intersectionRatio
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toBePartiallyChecked.ts
function toBePartiallyChecked(actual) {
	const htmlElement = getElementFromUserInput(actual, toBePartiallyChecked, this);
	const isValidInput = () => {
		return isInputElement(htmlElement) && htmlElement.type === "checkbox";
	};
	const isValidAriaElement = () => {
		return htmlElement.getAttribute("role") === "checkbox";
	};
	if (!isValidInput() && !isValidAriaElement()) return {
		pass: false,
		message: () => "only inputs with type=\"checkbox\" or elements with role=\"checkbox\" and a valid aria-checked attribute can be used with .toBePartiallyChecked(). Use .toHaveValue() instead"
	};
	const isPartiallyChecked = isAriaMixed(htmlElement);
	return {
		pass: isPartiallyChecked,
		message: () => {
			const is = isPartiallyChecked ? "is" : "is not";
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBePartiallyChecked`, "element", ""),
				"",
				`Received element ${is} partially checked:`,
				`  ${this.utils.printReceived(htmlElement.cloneNode(false))}`
			].join("\n");
		}
	};
}
function isAriaMixed(element) {
	const isMixed = getAriaChecked(element) === "mixed";
	if (!isMixed) {
		if (isInputElement(element) && ["checkbox", "radio"].includes(element.type)) {
			if (element.getAttribute("aria-checked") === "mixed") return true;
		}
	}
	return isMixed;
}

// ../vitest-src/packages/browser/src/client/tester/expect/toBeRequired.ts
const FORM_TAGS = ["SELECT", "TEXTAREA"];
const ARIA_FORM_TAGS = [
	"INPUT",
	"SELECT",
	"TEXTAREA"
];
const UNSUPPORTED_INPUT_TYPES = [
	"color",
	"hidden",
	"range",
	"submit",
	"image",
	"reset"
];
const SUPPORTED_ARIA_ROLES = [
	"checkbox",
	"combobox",
	"gridcell",
	"listbox",
	"radiogroup",
	"spinbutton",
	"textbox",
	"tree"
];
function isRequiredOnFormTagsExceptInput(element) {
	return FORM_TAGS.includes(getTag(element)) && element.hasAttribute("required");
}
function isRequiredOnSupportedInput(element) {
	return getTag(element) === "INPUT" && element.hasAttribute("required") && (element.hasAttribute("type") && !UNSUPPORTED_INPUT_TYPES.includes(element.getAttribute("type") || "") || !element.hasAttribute("type"));
}
function isElementRequiredByARIA(element) {
	return element.hasAttribute("aria-required") && element.getAttribute("aria-required") === "true" && (ARIA_FORM_TAGS.includes(getTag(element)) || element.hasAttribute("role") && SUPPORTED_ARIA_ROLES.includes(element.getAttribute("role") || ""));
}
function toBeRequired(element) {
	const htmlElement = getElementFromUserInput(element, toBeRequired, this);
	const isRequired = isRequiredOnFormTagsExceptInput(htmlElement) || isRequiredOnSupportedInput(htmlElement) || isElementRequiredByARIA(htmlElement);
	return {
		pass: isRequired,
		message: () => {
			const is = isRequired ? "is" : "is not";
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeRequired`, "element", ""),
				"",
				`Received element ${is} required:`,
				`  ${this.utils.printReceived(htmlElement.cloneNode(false))}`
			].join("\n");
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toBeVisible.ts
function toBeVisible(actual) {
	const htmlElement = getElementFromUserInput(actual, toBeVisible, this);
	const isInDocument = htmlElement.ownerDocument === htmlElement.getRootNode({ composed: true });
	beginAriaCaches();
	const isVisible = isInDocument && isElementVisible(htmlElement);
	endAriaCaches();
	return {
		pass: isVisible,
		message: () => {
			const is = isVisible ? "is" : "is not";
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toBeVisible`, "element", ""),
				"",
				`Received element ${is} visible${isInDocument ? "" : " (element is not in the document)"}:`,
				`  ${this.utils.printReceived(htmlElement.cloneNode(false))}`
			].join("\n");
		}
	};
}
function isElementVisible(element) {
	const isIvyaVisible = isElementVisible$1(element);
	if (server.browser !== "webkit") return isIvyaVisible;
	const detailsElement = element.closest("details");
	if (!detailsElement || element === detailsElement) return isIvyaVisible;
	return isElementVisibleInDetails(element);
}
function isElementVisibleInDetails(targetElement) {
	let currentElement = targetElement;
	while (currentElement) {
		if (currentElement.tagName === "DETAILS") {
			const isSummary = currentElement.querySelector("summary") === targetElement;
			if (!currentElement.open && !isSummary) return false;
		}
		currentElement = currentElement.parentElement;
	}
	return targetElement.offsetParent !== null;
}

// ../vitest-src/packages/browser/src/client/tester/expect/toContainElement.ts
function toContainElement(actual, expectedElement) {
	const containerElement = getElementFromUserInput(actual, toContainElement, this);
	const childElement = expectedElement !== null ? getElementFromUserInput(expectedElement, toContainElement, this) : null;
	return {
		pass: containerElement.contains(childElement),
		message: () => {
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toContainElement`, "element", "element"),
				"",
				this.utils.RECEIVED_COLOR(`${this.utils.stringify(containerElement.cloneNode(false))} ${this.isNot ? "contains:" : "does not contain:"} ${this.utils.stringify(childElement ? childElement.cloneNode(false) : null)}
        `)
			].join("\n");
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toContainHTML.ts
function getNormalizedHtml(container, htmlText) {
	const div = container.ownerDocument.createElement("div");
	div.innerHTML = htmlText;
	return div.innerHTML;
}
function toContainHTML(actual, htmlText) {
	const htmlElement = getElementFromUserInput(actual, toContainHTML, this);
	if (typeof htmlText !== "string") throw new TypeError(`.toContainHTML() expects a string value, got ${htmlText}`);
	return {
		pass: htmlElement.outerHTML.includes(getNormalizedHtml(htmlElement, htmlText)),
		message: () => {
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toContainHTML`, "element", ""),
				"Expected:",
				`  ${this.utils.EXPECTED_COLOR(htmlText)}`,
				"Received:",
				`  ${this.utils.printReceived(htmlElement.cloneNode(true))}`
			].join("\n");
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveAccessibleDescription.ts
function toHaveAccessibleDescription(actual, expectedAccessibleDescription) {
	const htmlElement = getElementFromUserInput(actual, toHaveAccessibleDescription, this);
	const actualAccessibleDescription = getElementAccessibleDescription(htmlElement, false);
	const defaultView = htmlElement.ownerDocument.defaultView || window;
	const missingExpectedValue = arguments.length === 1;
	let pass = false;
	if (missingExpectedValue) pass = actualAccessibleDescription !== "";
	else pass = expectedAccessibleDescription instanceof defaultView.RegExp ? expectedAccessibleDescription.test(actualAccessibleDescription) : this.equals(actualAccessibleDescription, expectedAccessibleDescription, this.customTesters);
	return {
		pass,
		message: () => {
			const to = this.isNot ? "not to" : "to";
			return getMessage(this, this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveAccessibleDescription`, "element", ""), `Expected element ${to} have accessible description`, expectedAccessibleDescription, "Received", actualAccessibleDescription);
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveAccessibleErrorMessage.ts
function toHaveAccessibleErrorMessage(actual, expectedAccessibleErrorMessage) {
	const htmlElement = getElementFromUserInput(actual, toHaveAccessibleErrorMessage, this);
	const actualAccessibleErrorMessage = getElementAccessibleErrorMessage(htmlElement) ?? "";
	const defaultView = htmlElement.ownerDocument.defaultView || window;
	const missingExpectedValue = arguments.length === 1;
	let pass = false;
	if (missingExpectedValue) pass = actualAccessibleErrorMessage !== "";
	else pass = expectedAccessibleErrorMessage instanceof defaultView.RegExp ? expectedAccessibleErrorMessage.test(actualAccessibleErrorMessage) : this.equals(actualAccessibleErrorMessage, expectedAccessibleErrorMessage, this.customTesters);
	return {
		pass,
		message: () => {
			const to = this.isNot ? "not to" : "to";
			if (expectedAccessibleErrorMessage == null) return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveAccessibleErrorMessage`, "element", ""),
				`Expected element ${to} have accessible error message, but got${!this.isNot ? " nothing" : ""}`,
				this.isNot ? this.utils.RECEIVED_COLOR(redent(actualAccessibleErrorMessage, 2)) : ""
			].filter(Boolean).join("\n\n");
			return getMessage(this, this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveAccessibleErrorMessage`, "element", ""), `Expected element ${to} have accessible error message`, expectedAccessibleErrorMessage, "Received", actualAccessibleErrorMessage);
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveAccessibleName.ts
function toHaveAccessibleName(actual, expectedAccessibleName) {
	const htmlElement = getElementFromUserInput(actual, toHaveAccessibleName, this);
	const actualAccessibleName = getElementAccessibleName(htmlElement, false);
	const missingExpectedValue = arguments.length === 1;
	const defaultView = htmlElement.ownerDocument.defaultView || window;
	let pass = false;
	if (missingExpectedValue) pass = actualAccessibleName !== "";
	else pass = expectedAccessibleName instanceof defaultView.RegExp ? expectedAccessibleName.test(actualAccessibleName) : this.equals(actualAccessibleName, expectedAccessibleName, this.customTesters);
	return {
		pass,
		message: () => {
			const to = this.isNot ? "not to" : "to";
			return getMessage(this, this.utils.matcherHint(`${this.isNot ? ".not" : ""}.${toHaveAccessibleName.name}`, "element", ""), `Expected element ${to} have accessible name`, expectedAccessibleName, "Received", actualAccessibleName);
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveAttribute.ts
function toHaveAttribute(actual, attribute, expectedValue) {
	const htmlElement = getElementFromUserInput(actual, toHaveAttribute, this);
	const isExpectedValuePresent = expectedValue !== void 0;
	const hasAttribute = htmlElement.hasAttribute(attribute);
	const receivedValue = htmlElement.getAttribute(attribute);
	return {
		pass: isExpectedValuePresent ? hasAttribute && this.equals(receivedValue, expectedValue, this.customTesters) : hasAttribute,
		message: () => {
			const to = this.isNot ? "not to" : "to";
			const receivedAttribute = hasAttribute ? printAttribute(this.utils.stringify, attribute, receivedValue) : null;
			const matcher = this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveAttribute`, "element", this.utils.printExpected(attribute), {
				secondArgument: isExpectedValuePresent ? this.utils.printExpected(expectedValue) : void 0,
				comment: getAttributeComment(this.utils.stringify, attribute, expectedValue)
			});
			return getMessage(this, matcher, `Expected the element ${to} have attribute`, printAttribute(this.utils.stringify, attribute, expectedValue), "Received", receivedAttribute);
		}
	};
}
function printAttribute(stringify, name, value) {
	return value === void 0 ? name : `${name}=${stringify(value)}`;
}
function getAttributeComment(stringify, name, value) {
	return value === void 0 ? `element.hasAttribute(${stringify(name)})` : `element.getAttribute(${stringify(name)}) === ${stringify(value)}`;
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveClass.ts
function toHaveClass(actual, ...params) {
	const htmlElement = getElementFromUserInput(actual, toHaveClass, this);
	const { expectedClassNames, options } = getExpectedClassNamesAndOptions(params);
	const received = splitClassNames(htmlElement.getAttribute("class"));
	const expected = expectedClassNames.reduce((acc, className) => {
		return acc.concat(typeof className === "string" || !className ? splitClassNames(className) : className);
	}, []);
	const hasRegExp = expected.some((className) => className instanceof RegExp);
	if (options.exact && hasRegExp) throw new Error("Exact option does not support RegExp expected class names");
	if (options.exact) return {
		pass: isSubset$1(expected, received) && expected.length === received.length,
		message: () => {
			const to = this.isNot ? "not to" : "to";
			return getMessage(this, this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveClass`, "element", this.utils.printExpected(expected.join(" "))), `Expected the element ${to} have EXACTLY defined classes`, expected.join(" "), "Received", received.join(" "));
		}
	};
	return expected.length > 0 ? {
		pass: isSubset$1(expected, received),
		message: () => {
			const to = this.isNot ? "not to" : "to";
			return getMessage(this, this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveClass`, "element", this.utils.printExpected(expected.join(" "))), `Expected the element ${to} have class`, expected.join(" "), "Received", received.join(" "));
		}
	} : {
		pass: this.isNot ? received.length > 0 : false,
		message: () => this.isNot ? getMessage(this, this.utils.matcherHint(".not.toHaveClass", "element", ""), "Expected the element to have classes", "(none)", "Received", received.join(" ")) : [this.utils.matcherHint(`.toHaveClass`, "element"), "At least one expected class must be provided."].join("\n")
	};
}
function getExpectedClassNamesAndOptions(params) {
	const lastParam = params.pop();
	let expectedClassNames, options;
	if (typeof lastParam === "object" && !(lastParam instanceof RegExp)) {
		expectedClassNames = params;
		options = lastParam;
	} else {
		expectedClassNames = params.concat(lastParam);
		options = { exact: false };
	}
	return {
		expectedClassNames,
		options
	};
}
function splitClassNames(str) {
	if (!str) return [];
	return str.split(/\s+/).filter((s) => s.length > 0);
}
function isSubset$1(subset, superset) {
	return subset.every((strOrRegexp) => typeof strOrRegexp === "string" ? superset.includes(strOrRegexp) : superset.some((className) => strOrRegexp.test(className)));
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveDisplayValue.ts
function toHaveDisplayValue(actual, expectedValue) {
	const htmlElement = getElementFromUserInput(actual, toHaveDisplayValue, this);
	const tagName = getTag(htmlElement);
	if (![
		"SELECT",
		"INPUT",
		"TEXTAREA"
	].includes(tagName)) throw new Error(".toHaveDisplayValue() currently supports only input, textarea or select elements, try with another matcher instead.");
	if (isInputElement(htmlElement) && ["radio", "checkbox"].includes(htmlElement.type)) throw new Error(`.toHaveDisplayValue() currently does not support input[type="${htmlElement.type}"], try with another matcher instead.`);
	const values = getValues(tagName, htmlElement);
	const expectedValues = getExpectedValues(expectedValue);
	const numberOfMatchesWithValues = expectedValues.filter((expected) => values.some((value) => expected instanceof RegExp ? expected.test(value) : this.equals(value, String(expected), this.customTesters))).length;
	const matchedWithAllValues = numberOfMatchesWithValues === values.length;
	const matchedWithAllExpectedValues = numberOfMatchesWithValues === expectedValues.length;
	return {
		pass: matchedWithAllValues && matchedWithAllExpectedValues,
		message: () => getMessage(this, this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveDisplayValue`, "element", ""), `Expected element ${this.isNot ? "not " : ""}to have display value`, expectedValue, "Received", values)
	};
}
function getValues(tagName, htmlElement) {
	return tagName === "SELECT" ? Array.from(htmlElement).filter((option) => option.selected).map((option) => option.textContent || "") : [htmlElement.value];
}
function getExpectedValues(expectedValue) {
	return Array.isArray(expectedValue) ? expectedValue : [expectedValue];
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveFocus.ts
function toHaveFocus(actual) {
	const htmlElement = getElementFromUserInput(actual, toHaveFocus, this);
	return {
		pass: htmlElement.ownerDocument.activeElement === htmlElement,
		message: () => {
			return [
				this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveFocus`, "element", ""),
				"",
				...this.isNot ? ["Received element is focused:", `  ${this.utils.printReceived(htmlElement)}`] : [
					"Expected element with focus:",
					`  ${this.utils.printExpected(htmlElement)}`,
					"Received element with focus:",
					`  ${this.utils.printReceived(htmlElement.ownerDocument.activeElement)}`
				]
			].join("\n");
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveFormValues.ts
function toHaveFormValues(actual, expectedValues) {
	const formElement = getElementFromUserInput(actual, toHaveFormValues, this);
	const defaultView = formElement.ownerDocument.defaultView || window;
	if (!(formElement instanceof defaultView.HTMLFieldSetElement) && !(formElement instanceof defaultView.HTMLFormElement)) throw new TypeError(`toHaveFormValues must be called on a form or a fieldset, instead got ${getTag(formElement)}`);
	if (!expectedValues || typeof expectedValues !== "object") throw new TypeError(`toHaveFormValues must be called with an object of expected form values. Got ${expectedValues}`);
	const formValues = getAllFormValues(formElement);
	return {
		pass: Object.entries(expectedValues).every(([name, expectedValue]) => this.equals(formValues[name], expectedValue, [arrayAsSetComparison, ...this.customTesters])),
		message: () => {
			const to = this.isNot ? "not to" : "to";
			const matcher = `${this.isNot ? ".not" : ""}.toHaveFormValues`;
			const commonKeyValues = {};
			for (const key in formValues) {
				if (!Object.hasOwn(expectedValues, key)) continue;
				commonKeyValues[key] = formValues[key];
			}
			return [
				this.utils.matcherHint(matcher, "element", ""),
				`Expected the element ${to} have form values`,
				this.utils.diff(expectedValues, commonKeyValues)
			].join("\n\n");
		}
	};
}
function getMultiElementValue(elements) {
	let type = "";
	for (const element of elements) {
		if (type && type !== element.type) throw new Error("Multiple form elements with the same name must be of the same type");
		type = element.type;
	}
	switch (type) {
		case "radio": {
			const selected = elements.find((radio) => radio.checked);
			return selected ? selected.value : void 0;
		}
		case "checkbox": return elements.filter((checkbox) => checkbox.checked).map((checkbox) => checkbox.value);
		default: return elements.map((element) => element.value);
	}
}
function getFormValue(container, name) {
	const elements = [...container.querySelectorAll(`[name="${cssEscape(name)}"]`)];
	/* istanbul ignore if */
	if (elements.length === 0) return;
	switch (elements.length) {
		case 1: return getSingleElementValue(elements[0]);
		default: return getMultiElementValue(elements);
	}
}
function getPureName(name) {
	return name.endsWith("[]") ? name.slice(0, -2) : name;
}
function getAllFormValues(container) {
	const values = {};
	for (const element of container.elements) {
		if (!("name" in element)) continue;
		const name = element.name;
		values[getPureName(name)] = getFormValue(container, name);
	}
	return values;
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveRole.ts
function toHaveRole(actual, expectedRole) {
	const htmlElement = getElementFromUserInput(actual, toHaveRole, this);
	beginAriaCaches();
	const actualRole = getAriaRole(htmlElement);
	endAriaCaches();
	return {
		pass: actualRole === expectedRole,
		message: () => {
			const to = this.isNot ? "not to" : "to";
			return getMessage(this, this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveRole`, "element", ""), `Expected element ${to} have role`, expectedRole, "Received", actualRole);
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveSelection.ts
function toHaveSelection(element, expectedSelection) {
	const htmlElement = getElementFromUserInput(element, toHaveSelection, this);
	const expectsSelection = expectedSelection !== void 0;
	if (expectsSelection && typeof expectedSelection !== "string") throw new Error(`expected selection must be a string or undefined`);
	const receivedSelection = getSelection(htmlElement);
	return {
		pass: expectsSelection ? this.equals(receivedSelection, expectedSelection, [arrayAsSetComparison, ...this.customTesters]) : Boolean(receivedSelection),
		message: () => {
			const to = this.isNot ? "not to" : "to";
			const matcher = this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveSelection`, "element", expectedSelection);
			return getMessage(this, matcher, `Expected the element ${to} have selection`, expectsSelection ? expectedSelection : "(any)", "Received", receivedSelection);
		}
	};
}
function getSelection(element) {
	const selection = element.ownerDocument.getSelection();
	if (!selection) return "";
	if (["INPUT", "TEXTAREA"].includes(getTag(element))) {
		const input = element;
		if (["radio", "checkbox"].includes(input.type)) return "";
		if (input.selectionStart == null || input.selectionEnd == null) return "";
		return input.value.toString().substring(input.selectionStart, input.selectionEnd);
	}
	if (selection.anchorNode === null || selection.focusNode === null) return "";
	const originalRange = selection.getRangeAt(0);
	const temporaryRange = element.ownerDocument.createRange();
	if (selection.containsNode(element, false)) {
		temporaryRange.selectNodeContents(element);
		selection.removeAllRanges();
		selection.addRange(temporaryRange);
	} else if (element.contains(selection.anchorNode) && element.contains(selection.focusNode)) {} else {
		const selectionStartsWithinElement = element === originalRange.startContainer || element.contains(originalRange.startContainer);
		const selectionEndsWithinElement = element === originalRange.endContainer || element.contains(originalRange.endContainer);
		selection.removeAllRanges();
		if (selectionStartsWithinElement || selectionEndsWithinElement) {
			temporaryRange.selectNodeContents(element);
			if (selectionStartsWithinElement) temporaryRange.setStart(originalRange.startContainer, originalRange.startOffset);
			if (selectionEndsWithinElement) temporaryRange.setEnd(originalRange.endContainer, originalRange.endOffset);
			selection.addRange(temporaryRange);
		}
	}
	const result = selection.toString();
	selection.removeAllRanges();
	selection.addRange(originalRange);
	return result;
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveStyle.ts
const browser = server.config.browser.name;
const isChromium = browser === "chrome" || browser === "chromium" || browser === "edge";
const usedValuesProps = /* @__PURE__ */ new Set([
	"backgroundPosition",
	"background-position",
	"bottom",
	"left",
	"right",
	"top",
	"height",
	"width",
	"margin-bottom",
	"marginBottom",
	"margin-left",
	"marginLeft",
	"margin-right",
	"marginRight",
	"margin-top",
	"marginTop",
	"min-height",
	"minHeight",
	"min-width",
	"minWidth",
	"padding-bottom",
	"padding-left",
	"padding-right",
	"padding-top",
	"text-indent",
	"paddingBottom",
	"paddingLeft",
	"paddingRight",
	"paddingTop",
	"textIndent"
]);
function toHaveStyle(actual, css) {
	const htmlElement = getElementFromUserInput(actual, toHaveStyle, this);
	const { getComputedStyle } = htmlElement.ownerDocument.defaultView;
	const expected = typeof css === "object" ? getStyleFromObjectCSS(css) : computeCSSStyleDeclaration(css);
	const received = getComputedStyle(htmlElement);
	const receivedCustomKeys = new Set(Array.from(htmlElement.style));
	return {
		pass: isSubset(expected, htmlElement, received, receivedCustomKeys),
		message: () => {
			const matcher = `${this.isNot ? ".not" : ""}.toHaveStyle`;
			const expectedKeys = new Set(Object.keys(expected));
			const receivedString = printoutObjectStyles(Array.from(received).filter((prop) => expectedKeys.has(prop)).reduce((obj, prop) => {
				obj[prop] = (receivedCustomKeys.has(prop) && usedValuesProps.has(prop) ? htmlElement.style : received)[prop];
				return obj;
			}, {}));
			const diff = receivedString === "" ? "Expected styles could not be parsed by the browser. Did you make a typo?" : this.utils.diff(printoutObjectStyles(expected), receivedString);
			return [this.utils.matcherHint(matcher, "element", ""), diff].join("\n\n");
		}
	};
}
function getStyleFromObjectCSS(css) {
	const doc = isChromium ? document : document.implementation.createHTMLDocument("");
	const copy = doc.createElement("div");
	doc.body.appendChild(copy);
	const keys = Object.keys(css);
	keys.forEach((property) => {
		copy.style[property] = css[property];
	});
	const styles = {};
	const computedStyles = window.getComputedStyle(copy);
	keys.forEach((property) => {
		const value = (usedValuesProps.has(property) ? copy.style : computedStyles)[property];
		if (value != null) styles[property] = value;
	});
	copy.remove();
	return styles;
}
function computeCSSStyleDeclaration(css) {
	const doc = isChromium || browser === "webkit" ? document : document.implementation.createHTMLDocument("");
	const rootElement = doc.createElement("div");
	rootElement.setAttribute("style", css.replace(/\n/g, ""));
	doc.body.appendChild(rootElement);
	const computedStyle = window.getComputedStyle(rootElement);
	const styleDeclaration = Array.from(rootElement.style).reduce((acc, prop) => {
		acc[prop] = usedValuesProps.has(prop) ? rootElement.style.getPropertyValue(prop) : computedStyle.getPropertyValue(prop);
		return acc;
	}, {});
	rootElement.remove();
	return styleDeclaration;
}
function printoutObjectStyles(styles) {
	return Object.keys(styles).sort().map((prop) => `${prop}: ${styles[prop]};`).join("\n");
}
function isSubset(styles, element, computedStyle, receivedCustomKeys) {
	const keys = Object.keys(styles);
	if (!keys.length) return false;
	return keys.every((prop) => {
		const value = styles[prop];
		const isCustomProperty = prop.startsWith("--");
		const spellingVariants = [prop];
		if (!isCustomProperty) spellingVariants.push(prop.toLowerCase());
		return spellingVariants.some((name) => {
			const styleSheet = receivedCustomKeys.has(prop) && usedValuesProps.has(prop) ? element.style : computedStyle;
			return styleSheet[name] === value || styleSheet.getPropertyValue(name) === value;
		});
	});
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveTextContent.ts
function toHaveTextContent(actual, matcher, options = { normalizeWhitespace: true }) {
	const node = getNodeFromUserInput(actual, toHaveTextContent, this);
	const textContent = options.normalizeWhitespace ? normalize(node.textContent || "") : (node.textContent || "").replace(/\u00A0/g, " ");
	if (matcher === void 0) return {
		pass: textContent !== "",
		message: () => {
			const to = this.isNot ? "not to" : "to";
			return getMessage(this, this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveTextContent`, "element", ""), `Expected element ${to} have text content`, "", "Received", textContent);
		}
	};
	const expectedText = String(matcher);
	return {
		pass: textContent === expectedText,
		message: () => {
			const to = this.isNot ? "not to" : "to";
			return getMessage(this, this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveTextContent`, "element", ""), `Expected element ${to} have text content`, expectedText, "Received", textContent);
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toHaveValue.ts
function toHaveValue(actual, expectedValue) {
	const htmlElement = getElementFromUserInput(actual, toHaveValue, this);
	if (isInputElement(htmlElement) && ["checkbox", "radio"].includes(htmlElement.type)) throw new Error("input with type=checkbox or type=radio cannot be used with .toHaveValue(). Use .toBeChecked() for type=checkbox or .toHaveFormValues() instead");
	const receivedValue = getSingleElementValue(htmlElement);
	const expectsValue = expectedValue !== void 0;
	let expectedTypedValue = expectedValue;
	let receivedTypedValue = receivedValue;
	if (expectedValue == receivedValue && expectedValue !== receivedValue) {
		expectedTypedValue = `${expectedValue} (${typeof expectedValue})`;
		receivedTypedValue = `${receivedValue} (${typeof receivedValue})`;
	}
	return {
		pass: expectsValue ? this.equals(receivedValue, expectedValue, [arrayAsSetComparison, ...this.customTesters]) : Boolean(receivedValue),
		message: () => {
			const to = this.isNot ? "not to" : "to";
			const matcher = this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toHaveValue`, "element", expectedValue);
			return getMessage(this, matcher, `Expected the element ${to} have value`, expectsValue ? expectedTypedValue : "(any)", "Received", receivedTypedValue);
		}
	};
}

// ../vitest-src/packages/browser/src/client/tester/expect/toMatchTextContent.ts
function toMatchTextContent(actual, matcher, options = { normalizeWhitespace: true }) {
	const node = getNodeFromUserInput(actual, toMatchTextContent, this);
	const textContent = options.normalizeWhitespace ? normalize(node.textContent || "") : (node.textContent || "").replace(/\u00A0/g, " ");
	const checkingWithEmptyString = textContent !== "" && matcher === "";
	return {
		pass: !checkingWithEmptyString && matches(textContent, matcher),
		message: () => {
			const to = this.isNot ? "not to" : "to";
			return getMessage(this, this.utils.matcherHint(`${this.isNot ? ".not" : ""}.toMatchTextContent`, "element", ""), checkingWithEmptyString ? `Checking with empty string will always match, use .toBeEmptyDOMElement() instead` : `Expected element ${to} match text content`, matcher, "Received", textContent);
		}
	};
}

// v-m.ts
const matchers = {
	toBeDisabled,
	toBeEnabled,
	toBeEmptyDOMElement,
	toBeInTheDocument,
	toBeInViewport,
	toBeInvalid,
	toBeRequired,
	toBeValid,
	toBeVisible,
	toContainElement,
	toContainHTML,
	toHaveAccessibleDescription,
	toHaveAccessibleErrorMessage,
	toHaveAccessibleName,
	toHaveAttribute,
	toHaveClass,
	toHaveFocus,
	toHaveFormValues,
	toHaveStyle,
	toHaveTextContent,
	toMatchTextContent,
	toHaveValue,
	toHaveDisplayValue,
	toBeChecked,
	toBePartiallyChecked,
	toHaveRole,
	toHaveSelection
};

export { matchers };