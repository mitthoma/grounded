import { D as defineComponent, w as withAsyncContext, J as ssrRenderAttrs, q as mergeProps, K as ssrRenderAttr, u as unref, L as includeBooleanAttr, M as ssrInterpolate, N as ssrRenderClass, F as ref, O as computed, P as ssrRenderList$1, r as reactive, Q as toValue, R as isPlainObject, x as getCurrentInstance, d as onServerPrefetch, C as isRef, z as shallowRef, y as toRef, T as nextTick, U as queuePostFlushCb, B as useSSRContext } from '../_/vue.mjs';
import { fnv1a64Base36 } from 'fnv1a-64';
import { identify } from 'object-identity';
import { t as tryUseNuxtApp, v as vforBound, f as fetchDefaults, p as prodReporters, d as docsBase, $ as $fetch$1, u as useNuxtApp, a as asyncDataDefaults, i as isUntrustedError, c as createError } from '../virtual/entry.mjs';
import { defineProdDiagnostics } from 'nostics';
import '../nitro/nitro.mjs';
import 'unhead/server';
import 'unhead/legacy';
import 'unhead/plugins';
import 'node:http';
import 'node:https';
import 'node:events';
import 'node:buffer';
import 'node:fs';
import 'node:path';
import 'node:crypto';
import '../routes/renderer.mjs';
import 'vue-bundle-renderer/runtime';
import 'devalue';
import 'nostics/formatters/ansi';
import 'vue-router';

// node_modules/nuxt/dist/app/utils/hash.js
/**
* Hash an arbitrary value into a short, stable string key.
*
* Values are serialized to a canonical, locale-independent representation
* (equal structures hash equally regardless of key order or runtime locale),
* then digested with a fast non-cryptographic hash. This is what `useFetch` and
* `useAsyncData` use internally to derive their cache keys, so it is safe to use
* for the same purpose in your own code.
*
* The digest is non-cryptographic and must not be used for integrity checks.
*
* @since 4.5.0
*/
function hashKey(value) {
	return fnv1a64Base36(identify(value));
}
// node_modules/nuxt/dist/app/utils/debounce-tick.js
/**
* Debounce an async function so that repeated calls within the same tick are
* collapsed into a single call (plus a trailing call if arguments arrived
* while the debounced call was still pending).
*
* Adapted from https://github.com/unjs/perfect-debounce with the timeout
* replaced by Vue's post-flush callback queue.
*/
function debounceTick(fn, options = {}) {
	let leadingValue;
	let active = false;
	let resolveList = [];
	let currentPromise;
	let trailingArgs;
	const applyFn = (_this, args) => {
		const promise = _applyPromised(fn, _this, args);
		currentPromise = promise;
		promise.finally(() => {
			currentPromise = void 0;
			if (trailingArgs && !active) {
				const args = trailingArgs;
				trailingArgs = void 0;
				applyFn(_this, args);
			}
		});
		return promise;
	};
	return function(...args) {
		trailingArgs = args;
		if (currentPromise) return currentPromise;
		return new Promise((resolve) => {
			const shouldCallNow = options.leading && !active;
			if (!active) {
				active = true;
				queuePostFlushCb(() => {
					active = false;
					const flushArgs = trailingArgs ?? args;
					trailingArgs = void 0;
					const promise = options.leading ? leadingValue : applyFn(this, flushArgs);
					for (const _resolve of resolveList) _resolve(promise);
					resolveList = [];
				});
			}
			if (shouldCallNow) {
				leadingValue = applyFn(this, args);
				resolve(leadingValue);
			} else resolveList.push(resolve);
		});
	};
}
async function _applyPromised(fn, _this, args) {
	return await fn.apply(_this, args);
}
// node_modules/nuxt/dist/app/diagnostics/data.js
/**
* E3xxx
* Data fetching (useFetch / useAsyncData) runtime diagnostics.
*/
var dataDiagnostics = /* #__PURE__ */ defineProdDiagnostics({
	docsBase,
	reporters: prodReporters
});
// node_modules/nuxt/dist/app/composables/asyncData.js
/** @internal */
function _createUseAsyncData(options = {}) {
	{
		function useAsyncData(...args) {
			const autoKey = typeof args[args.length - 1] === "string" ? args.pop() : void 0;
			if (_isAutoKeyNeeded(args[0], args[1])) args.unshift(autoKey);
			let [_key, _handler, opts = {}] = args;
			const key = isRef(_key) || typeof _key === "function" ? computed(() => toValue(_key)) : { value: _key };
			if (!key.value || typeof key.value !== "string") throw dataDiagnostics.NUXT_E3008();
			if (typeof _handler !== "function") throw dataDiagnostics.NUXT_E3009();
			const shouldFactoryOptionsOverride = typeof options === "function";
			const nuxtApp = useNuxtApp();
			const factoryOptions = shouldFactoryOptionsOverride ? options(opts) : options;
			if (!shouldFactoryOptionsOverride) for (const key in factoryOptions) {
				if (factoryOptions[key] === void 0) continue;
				if (opts[key] !== void 0) continue;
				opts[key] = factoryOptions[key];
			}
			opts.server ??= true;
			opts.default ??= getDefault;
			opts.getCachedData ??= getDefaultCachedData;
			opts.lazy ??= false;
			opts.immediate ??= true;
			opts.deep ??= asyncDataDefaults.deep;
			opts.dedupe ??= "cancel";
			opts.enabled ??= true;
			if (shouldFactoryOptionsOverride) for (const key in factoryOptions) {
				if (factoryOptions[key] === void 0) continue;
				opts[key] = factoryOptions[key];
			}
			nuxtApp._asyncData[key.value];
			let lastEntry;
			const getEntry = () => nuxtApp._asyncData[key.value] ?? lastEntry;
			function createInitialFetch() {
				const initialFetchOptions = {
					cause: "initial",
					dedupe: opts.dedupe
				};
				const existing = nuxtApp._asyncData[key.value];
				if (!existing?._init) {
					initialFetchOptions.cachedData = opts.getCachedData(key.value, nuxtApp, { cause: "initial" });
					nuxtApp._asyncData[key.value] = buildAsyncData(nuxtApp, key.value, _handler, opts, initialFetchOptions.cachedData);
					nuxtApp._asyncData[key.value]._initialCachedData = initialFetchOptions.cachedData;
				} else if (nuxtApp._asyncDataPromises[key.value]) initialFetchOptions.cachedData = existing._initialCachedData;
				lastEntry = nuxtApp._asyncData[key.value];
				return () => nuxtApp._asyncData[key.value].execute(initialFetchOptions);
			}
			const initialFetch = createInitialFetch();
			registerAsyncData(nuxtApp._asyncData[key.value]);
			const fetchOnServer = opts.server !== false && nuxtApp.payload.serverRendered;
			const isWithinVaporComponent = () => {
				return false;
			};
			if (fetchOnServer && opts.immediate) {
				const promise = initialFetch();
				if (getCurrentInstance() || isWithinVaporComponent()) onServerPrefetch(() => promise);
				else nuxtApp.hook("app:created", async () => {
					await promise;
				});
			}
			const asyncReturn = {
				data: writableComputedRef(() => getEntry()?.data, !opts.deep),
				pending: writableComputedRef(() => getEntry()?.pending),
				status: writableComputedRef(() => getEntry()?.status),
				error: writableComputedRef(() => getEntry()?.error),
				refresh: (...args) => {
					if (!nuxtApp._asyncData[key.value]?._init) return createInitialFetch()();
					return nuxtApp._asyncData[key.value].execute(...args);
				},
				execute: (...args) => asyncReturn.refresh(...args),
				clear: () => {
					const entry = nuxtApp._asyncData[key.value];
					if (entry?._abortController) try {
						entry._abortController.abort(new DOMException("AsyncData aborted by user.", "AbortError"));
					} finally {
						entry._abortController = void 0;
					}
					clearNuxtDataByKey(nuxtApp, key.value);
				}
			};
			const asyncDataPromise = Promise.resolve(nuxtApp._asyncDataPromises[key.value]).then(() => asyncReturn);
			Object.assign(asyncDataPromise, asyncReturn);
			Object.defineProperties(asyncDataPromise, {
				then: {
					enumerable: true,
					value: asyncDataPromise.then.bind(asyncDataPromise)
				},
				catch: {
					enumerable: true,
					value: asyncDataPromise.catch.bind(asyncDataPromise)
				},
				finally: {
					enumerable: true,
					value: asyncDataPromise.finally.bind(asyncDataPromise)
				}
			});
			return asyncDataPromise;
		}
		return useAsyncData;
	}
}
var useAsyncData = _createUseAsyncData();
function writableComputedRef(getter, shallow = false) {
	const forwardedRef = computed({
		get() {
			return getter()?.value;
		},
		set(value) {
			const ref = getter();
			if (ref) ref.value = value;
		}
	});
	if (shallow) forwardedRef.__v_isShallow = true;
	return forwardedRef;
}
/** @internal */
function _isAutoKeyNeeded(keyOrFetcher, fetcher) {
	if (typeof keyOrFetcher === "string") return false;
	if (typeof keyOrFetcher === "object" && keyOrFetcher !== null) return false;
	if (typeof keyOrFetcher === "function" && typeof fetcher === "function") return false;
	return true;
}
function registerAsyncData(data) {
	if (data._deps++ === 0 && data._init) data._on();
}
function clearNuxtDataByKey(nuxtApp, key) {
	delete nuxtApp.payload.data[key];
	delete nuxtApp.payload._errors[key];
	if (nuxtApp._asyncData[key]) {
		nuxtApp._asyncData[key].data.value = unref(nuxtApp._asyncData[key]._default());
		nuxtApp._asyncData[key].error.value = void 0;
		nuxtApp._asyncData[key].status.value = "idle";
		nuxtApp._asyncData[key]._initialCachedData = void 0;
	}
	delete nuxtApp._asyncDataPromises[key];
}
function pick(obj, keys) {
	const newObj = {};
	for (const key of keys) newObj[key] = obj[key];
	return newObj;
}
function buildAsyncData(nuxtApp, key, _handler, options, initialCachedData) {
	if (!Object.hasOwn(nuxtApp.payload._errors, key)) nuxtApp.payload._errors[key] = void 0;
	const hasCustomGetCachedData = options.getCachedData !== getDefaultCachedData;
	const handler = _handler ;
	const _ref = options.deep ? ref : shallowRef;
	const hasCachedData = initialCachedData !== void 0;
	let unsubRefreshAsyncData;
	const asyncData = {
		data: _ref(hasCachedData ? initialCachedData : options.default()),
		pending: computed(() => asyncData.status.value === "pending"),
		error: toRef(nuxtApp.payload._errors, key),
		status: shallowRef("idle"),
		execute: (...args) => {
			const [_opts, newValue = void 0] = args;
			const opts = _opts && newValue === void 0 && typeof _opts === "object" ? _opts : {};
			if (nuxtApp._asyncDataPromises[key]) {
				if ((opts.dedupe ?? options.dedupe) === "defer") return nuxtApp._asyncDataPromises[key];
			}
			{
				const cachedData = "cachedData" in opts ? opts.cachedData : options.getCachedData(key, nuxtApp, { cause: opts.cause ?? "refresh:manual" });
				if (cachedData !== void 0) {
					if (opts.cause !== "initial" && nuxtApp._asyncDataPromises[key]) {
						asyncData._abortController?.abort(new DOMException("AsyncData request cancelled by cache hit", "AbortError"));
						asyncData._abortController = void 0;
						delete nuxtApp._asyncDataPromises[key];
					}
					if (options.serialize !== false) nuxtApp.payload.data[key] = cachedData;
					asyncData.data.value = cachedData;
					asyncData.error.value = void 0;
					asyncData.status.value = "success";
					return Promise.resolve(cachedData);
				}
			}
			if (toValue(options.enabled) === false) return Promise.resolve(asyncData.data.value);
			if (asyncData._abortController) asyncData._abortController.abort(new DOMException("AsyncData request cancelled by deduplication", "AbortError"));
			asyncData._abortController = new AbortController();
			asyncData.status.value = "pending";
			const cleanupController = new AbortController();
			const promise = new Promise((resolve, reject) => {
				try {
					const timeout = opts.timeout ?? options.timeout;
					const mergedSignal = mergeAbortSignals([asyncData._abortController?.signal, opts?.signal], cleanupController.signal, timeout);
					if (mergedSignal.aborted) {
						const reason = mergedSignal.reason;
						reject(reason instanceof Error ? reason : new DOMException(String(reason ?? "Aborted"), "AbortError"));
						return;
					}
					const onAbort = () => {
						const reason = mergedSignal.reason;
						reject(reason instanceof Error ? reason : new DOMException(String(reason ?? "Aborted"), "AbortError"));
					};
					mergedSignal.addEventListener("abort", onAbort, { once: true });
					cleanupController.signal.addEventListener("abort", () => mergedSignal.removeEventListener("abort", onAbort), { once: true });
					const ctx = { signal: mergedSignal };
					let run = () => Promise.resolve(handler(nuxtApp, ctx));
					if (options.middleware?.length) for (let i = options.middleware.length - 1; i >= 0; i--) {
						const middleware = options.middleware[i];
						const next = run;
						run = () => Promise.resolve(middleware(next, ctx));
					}
					return run().then(resolve, reject);
				} catch (err) {
					reject(err);
				}
			}).then(async (_result) => {
				if (nuxtApp._asyncDataPromises[key] !== promise) return;
				let result = _result;
				if (options.transform) {
					result = await options.transform(_result);
					if (nuxtApp._asyncDataPromises[key] !== promise) return;
				}
				if (options.pick) result = pick(result, options.pick);
				if (options.serialize !== false) nuxtApp.payload.data[key] = result;
				asyncData.data.value = result;
				asyncData.error.value = void 0;
				asyncData.status.value = "success";
			}).catch((error) => {
				if (nuxtApp._asyncDataPromises[key] !== promise) return nuxtApp._asyncDataPromises[key];
				if (asyncData._abortController?.signal.aborted) return;
				if (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") {
					asyncData.status.value = "idle";
					return;
				}
				const masked = isUntrustedError(error);
				if (masked && !hasStatus(error)) nuxtApp.ssrContext?.["~captureError"]?.(error);
				asyncData.error.value = masked ? createError({
					status: 500,
					statusText: "Internal Server Error"
				}) : createError(error);
				asyncData.data.value = unref(options.default());
				asyncData.status.value = "error";
			}).finally(() => {
				cleanupController.abort();
				if (nuxtApp._asyncDataPromises[key] === promise) delete nuxtApp._asyncDataPromises[key];
			});
			nuxtApp._asyncDataPromises[key] = promise;
			return nuxtApp._asyncDataPromises[key];
		},
		_execute: debounceTick((...args) => asyncData.execute(...args)),
		_default: options.default,
		_deps: 0,
		_init: true,
		_hash: void 0,
		_on: () => {
			unsubRefreshAsyncData ??= nuxtApp.hook("app:data:refresh", async (keys) => {
				if (!keys || keys.includes(key)) await asyncData.execute({ cause: "refresh:hook" });
			});
		},
		_off: () => {
			unsubRefreshAsyncData?.();
			unsubRefreshAsyncData = void 0;
			if (nuxtApp._asyncData[key] !== asyncData) return;
			if (nuxtApp._asyncData[key]?._init) nuxtApp._asyncData[key]._init = false;
			if (nuxtApp._asyncDataPromises[key]) {
				asyncData._abortController?.abort(new DOMException("AsyncData request cancelled by unmount", "AbortError"));
				delete nuxtApp._asyncDataPromises[key];
				if (asyncData.status.value === "pending") asyncData.status.value = "idle";
			}
			if (!hasCustomGetCachedData) nextTick(() => {
				if (asyncData._deps > 0) return;
				asyncData.execute = () => Promise.resolve();
				if (nuxtApp._asyncData[key] === asyncData) {
					clearNuxtDataByKey(nuxtApp, key);
					delete nuxtApp._asyncData[key];
				}
			});
		}
	};
	return asyncData;
}
var getDefault = () => void 0;
function hasStatus(error) {
	const { status, statusCode } = error ?? {};
	return typeof status === "number" || typeof statusCode === "number";
}
var getDefaultCachedData = (key, nuxtApp, ctx) => {
	if (nuxtApp.isHydrating) return Object.hasOwn(nuxtApp.payload.data, key) ? nuxtApp.payload.data[key] : void 0;
	if (ctx.cause === "initial") return Object.hasOwn(nuxtApp.static.data, key) ? nuxtApp.static.data[key] : void 0;
};
function mergeAbortSignals(signals, cleanupSignal, timeout) {
	const list = signals.filter((s) => !!s);
	if (typeof timeout === "number" && timeout >= 0) {
		const timeoutSignal = AbortSignal.timeout?.(timeout);
		if (timeoutSignal) list.push(timeoutSignal);
	}
	if (AbortSignal.any) return AbortSignal.any(list);
	const controller = new AbortController();
	for (const sig of list) if (sig.aborted) {
		const reason = sig.reason ?? new DOMException("Aborted", "AbortError");
		try {
			controller.abort(reason);
		} catch {
			controller.abort();
		}
		return controller.signal;
	}
	const onAbort = () => {
		const reason = list.find((s) => s.aborted)?.reason ?? new DOMException("Aborted", "AbortError");
		try {
			controller.abort(reason);
		} catch {
			controller.abort();
		}
	};
	for (const sig of list) sig.addEventListener?.("abort", onAbort, {
		once: true,
		signal: cleanupSignal
	});
	return controller.signal;
}
// node_modules/nuxt/dist/app/composables/ssr.js
var $fetch$2 = $fetch$1;
/** @since 3.0.0 */
function useRequestEvent(nuxtApp) {
	nuxtApp ||= useNuxtApp();
	return nuxtApp.ssrContext?.event;
}
var UNFORWARDED_HEADERS = /* @__PURE__ */ new Set([
	"accept",
	"accept-encoding",
	"connection",
	"content-length",
	"content-md5",
	"content-type",
	"expect",
	"host",
	"if-match",
	"if-modified-since",
	"if-none-match",
	"if-range",
	"if-unmodified-since",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"range",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade"
]);
function forwardRequestHeaders(event, request, options) {
	const isLocal = typeof request === "string" && request[0] === "/";
	const headers = new Headers(options?.headers);
	for (const [name, value] of event.headers || event.req.headers) if ((!UNFORWARDED_HEADERS.has(name) || name === "host" && isLocal) && !headers.has(name)) headers.set(name, value);
	const context = options?.context || event.context;
	return {
		...options,
		headers,
		context
	};
}
var requestFetchers = /* @__PURE__ */ new WeakMap();
function createRequestFetch(event) {
	const base = $fetch$2;
	return base.create({}, { fetch: (request, options) => {
		const init = forwardRequestHeaders(event, request, options);
		const context = init.context;
		return base.native(request, init, {
			...context,
			nuxt: void 0
		});
	} });
}
/** @since 3.2.0 */
function useRequestFetch() {
	const event = useRequestEvent();
	if (!event) return $fetch$2;
	let fetcher = requestFetchers.get(event);
	if (!fetcher) {
		fetcher = createRequestFetch(event);
		requestFetchers.set(event, fetcher);
	}
	return fetcher;
}
// node_modules/nuxt/dist/app/composables/fetch.js
var $fetch = $fetch$1;
var MAYBE_REF_OR_GETTER_OPTION_KEYS = [
	"method",
	"baseURL",
	"query",
	"params",
	"body",
	"headers"
];
function generateOptionSegments(opts) {
	const segments = [toValue(opts.method)?.toUpperCase() || "GET", toValue(opts.baseURL)];
	for (const _obj of [opts.query || opts.params]) {
		const obj = toValue(_obj);
		if (!obj) continue;
		const unwrapped = {};
		for (const [key, value] of Object.entries(obj)) unwrapped[toValue(key)] = toValue(value);
		segments.push(unwrapped);
	}
	if (opts.body != null) {
		const value = toValue(opts.body);
		if (!value) segments.push(hashKey(value));
		else if (value instanceof ArrayBuffer) segments.push(hashKey(Object.fromEntries([...new Uint8Array(value).entries()].map(([k, v]) => [k, v.toString()]))));
		else if (value instanceof FormData) {
			const entries = [];
			for (const entry of value.entries()) {
				const [key, val] = entry;
				entries.push([key, val instanceof File ? `${val.name}:${val.size}:${val.lastModified}` : val]);
			}
			segments.push(hashKey(entries));
		} else if (isPlainObject(value)) segments.push(hashKey(reactive(value)));
		else try {
			segments.push(hashKey(value));
		} catch {
			dataDiagnostics.NUXT_E3002({ cause: value });
		}
	}
	return segments;
}
/** @internal */
function _createUseFetch(options = {}) {
	{
		function useFetch(request, arg1, arg2) {
			const [opts = {}, autoKey] = typeof arg1 === "string" ? [{}, arg1] : [arg1, arg2];
			const factoryOptions = typeof options === "function" ? options(opts) : options;
			const { key: keyOption, $fetch: customFetch, server, lazy, default: defaultFn, transform, pick, watch: watchSources, immediate, getCachedData, deep, dedupe, timeout, enabled, serialize, middleware, _keySegments: keySegments, ...fetchOptions } = {
				...typeof options === "function" ? {} : factoryOptions,
				...opts,
				...typeof options === "function" ? factoryOptions : {}
			};
			const _request = computed(() => toValue(request));
			const key = computed(() => toValue(keyOption) || "$f" + hashKey([
				autoKey,
				typeof _request.value === "string" ? _request.value : "",
				...generateOptionSegments(fetchOptions),
				...keySegments ? keySegments.map((segment) => toValue(segment)) : []
			]));
			if (!fetchOptions.baseURL && typeof _request.value === "string" && _request.value[0] === "/" && _request.value[1] === "/") throw dataDiagnostics.NUXT_E3001({ url: _request.value });
			const _fetchOptions = reactive({
				...fetchDefaults,
				...fetchOptions,
				cache: typeof fetchOptions.cache === "boolean" ? void 0 : fetchOptions.cache
			});
			const _asyncDataOptions = {
				server,
				lazy,
				default: defaultFn,
				transform,
				pick,
				immediate,
				getCachedData,
				deep,
				dedupe,
				timeout,
				enabled,
				serialize,
				middleware,
				watch: watchSources === false ? [] : [...watchSources || [], _fetchOptions]
			};
			if (watchSources === false) _asyncDataOptions._keyTriggersExecute = false;
			return useAsyncData(key, (_, { signal }) => {
				let _$fetch = customFetch || $fetch;
				if (!customFetch) {
					if (typeof _request.value === "string" && _request.value[0] === "/" && (!toValue(fetchOptions.baseURL) || toValue(fetchOptions.baseURL)[0] === "/")) _$fetch = useRequestFetch();
				}
				const resolvedOptions = {
					signal,
					..._fetchOptions
				};
				for (const key of MAYBE_REF_OR_GETTER_OPTION_KEYS) if (typeof resolvedOptions[key] === "function") resolvedOptions[key] = toValue(resolvedOptions[key]);
				return _$fetch(_request.value, resolvedOptions);
			}, _asyncDataOptions);
		}
		return useFetch;
	}
}
var useFetch = _createUseFetch();
// node_modules/nuxt/dist/app/components/render-list.js
function bound(source) {
	if (typeof source === "number" && source > 1e4 && tryUseNuxtApp()?.ssrContext?.islandContext) return vforBound(source);
	return source;
}
/**
* `ssrRenderList` from `vue/server-renderer`, with numeric sources clamped to
* `MAX_VFOR_LENGTH` while rendering a server component or island.
*
* @internal
*/
function ssrRenderList(source, renderItem) {
	ssrRenderList$1(bound(source), renderItem);
}
// app/pages/index.vue?vue&type=script&setup=true&lang.ts
var index_vue_vue_type_script_setup_true_lang_default = /*@__PURE__*/ defineComponent({
	__name: "index",
	__ssrInlineRender: true,
	async setup(__props) {
		let __temp, __restore;
		const STARTS = [
			"How does the tracker decide a website supports post-quantum key exchange?",
			"Who can give a nightshift agent its instructions?",
			"How many employees work on nightshift?"
		];
		const question = ref("");
		const asked = ref("");
		const busy = ref(false);
		const problem = ref("");
		const sentences = ref([]);
		const looked = ref([]);
		const retrieval = ref("");
		const declined = ref(null);
		const done = ref(null);
		const { data: library, error: libraryError } = ([__temp, __restore] = withAsyncContext(() => useFetch("/api/sources", { key: "sources" }, "$QD8d9NkvSp")), __temp = await __temp, __restore(), __temp);
		const quoted = computed(() => sentences.value.filter((s) => s.verdict === "quoted").length);
		const used = computed(() => new Set(sentences.value.map((s) => `${s.citation.sourceId}|${s.citation.heading}`)));
		const day = (iso) => new Intl.DateTimeFormat("en-US", {
			dateStyle: "medium",
			timeZone: "UTC"
		}).format(new Date(iso));
		const plain = (text) => text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*|__|`/g, "");
		const list = (items) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
		const whyDeclined = computed(() => {
			const d = declined.value;
			if (!d) return "";
			if (d.why === "unfamiliar-words") return d.missing.length ? `They never mention ${list(d.missing.map((w) => `“${w}”`))}.` : "The question uses words they never use.";
			if (d.why === "nothing-to-quote") return "The closest passages are tables or code, with no sentence to quote.";
			return "Nothing in them is close to this question.";
		});
		return (_ctx, _push, _parent, _attrs) => {
			_push(`<main${ssrRenderAttrs(mergeProps({ class: "page" }, _attrs))}><p class="mark">Grounded<span>.</span></p><h1>Ask the documents, get their own words back.</h1><p class="lede">Every sentence of an answer is a quote, shown where it sits in its source. If the documents do not say, you are told that instead.</p><form class="ask"><input${ssrRenderAttr("value", unref(question))} type="text" name="question" maxlength="400" autocomplete="off" aria-label="Your question" placeholder="Ask something the documents might answer"><button type="submit"${includeBooleanAttr(unref(busy)) ? " disabled" : ""}>${ssrInterpolate(unref(busy) ? "Looking" : "Ask")}</button></form>`);
			if (!unref(asked)) {
				_push(`<ul class="starts" aria-label="Questions to start with"><!--[-->`);
				ssrRenderList(STARTS, (s) => {
					_push(`<li><button type="button">${ssrInterpolate(s)}</button></li>`);
				});
				_push(`<!--]--></ul>`);
			} else _push(`<!---->`);
			if (unref(library)) _push(`<p class="scope">Searching ${ssrInterpolate(unref(library).passages)} passages from ${ssrInterpolate(unref(library).sources.length)} documents.</p>`);
			else if (unref(libraryError)) _push(`<p class="problem" role="alert">${ssrInterpolate(unref(libraryError).statusMessage || "The list of documents did not load.")}</p>`);
			else _push(`<!---->`);
			if (unref(problem)) _push(`<p class="problem" role="alert">${ssrInterpolate(unref(problem))}</p>`);
			else _push(`<!---->`);
			if (unref(asked) && (unref(sentences).length || unref(declined) || unref(done))) {
				_push(`<section class="result" aria-live="polite">`);
				if (unref(declined)) _push(`<div class="declined"><p class="big">The documents do not say.</p><p class="why">${ssrInterpolate(unref(whyDeclined))}</p></div>`);
				else {
					_push(`<!--[--><h2>What the documents say</h2><p class="how">${ssrInterpolate(unref(retrieval) === "words-only" ? "Found by matching words. The model that also matches meaning is not running here." : "Found by matching words and meaning.")}</p><ol class="rows"><!--[-->`);
					ssrRenderList(unref(sentences), (s) => {
						_push(`<li class="row"><p class="said"><span class="n">${ssrInterpolate(s.citation.n)}</span>${ssrInterpolate(plain(s.text))}</p><div class="thread" aria-hidden="true"></div><div class="where"><p class="file"><a${ssrRenderAttr("href", s.citation.url)} rel="noopener">${ssrInterpolate(s.citation.sourceId)}</a></p><p class="section">${ssrInterpolate(s.citation.heading || s.citation.title)}</p><p class="passage">${ssrInterpolate(plain(s.context.before))}<mark>${ssrInterpolate(plain(s.text))}</mark>${ssrInterpolate(plain(s.context.after))}</p></div></li>`);
					});
					_push(`<!--]--></ol>`);
					if (unref(done)) _push(`<p class="${ssrRenderClass([{ bad: !unref(done).grounded }, "verdict"])}"><strong>${ssrInterpolate(unref(quoted))} of ${ssrInterpolate(unref(sentences).length)}</strong> ${ssrInterpolate(unref(sentences).length === 1 ? "sentence is a word-for-word quote" : "sentences are word-for-word quotes")} from the passage shown with ${ssrInterpolate(unref(sentences).length === 1 ? "it" : "them")}. Checked after the answer was built. </p>`);
					else _push(`<!---->`);
					_push(`<!--]-->`);
				}
				if (unref(looked).length) {
					_push(`<details><summary>What the search looked at</summary><table class="looked"><thead><tr><th scope="col">Passage</th><th scope="col" class="num">By words</th><th scope="col" class="num">By meaning</th></tr></thead><tbody><!--[-->`);
					ssrRenderList(unref(looked), (p, i) => {
						_push(`<tr class="${ssrRenderClass({ used: unref(used).has(`${p.sourceId}|${p.heading}`) })}"><td>${ssrInterpolate(p.sourceId)}`);
						if (p.heading) _push(`<!--[-->, ${ssrInterpolate(p.heading)}<!--]-->`);
						else _push(`<!---->`);
						_push(`</td><td class="num">${ssrInterpolate(p.wordRank ?? "not found")}</td><td class="num">${ssrInterpolate(p.meaningRank ?? (unref(retrieval) === "words-only" ? "not run" : "not found"))}</td></tr>`);
					});
					_push(`<!--]--></tbody></table></details>`);
				} else _push(`<!---->`);
				_push(`</section>`);
			} else _push(`<!---->`);
			if (unref(library)) {
				_push(`<section class="sources" aria-labelledby="sources-title"><h2 id="sources-title">The documents</h2><p>Nothing outside this list can be quoted. Each was fetched on the date shown and is cut into passages that keep their place in the original.</p><ul><!--[-->`);
				ssrRenderList(unref(library).sources, (s) => {
					_push(`<li><a${ssrRenderAttr("href", s.url)} rel="noopener">${ssrInterpolate(s.id)}</a><span>${ssrInterpolate(s.publisher)}, ${ssrInterpolate(s.passages)} passages, fetched ${ssrInterpolate(day(s.fetchedAt))}</span></li>`);
				});
				_push(`<!--]--></ul></section>`);
			} else _push(`<!---->`);
			_push(`</main>`);
		};
	}
});
// app/pages/index.vue
var _sfc_setup = index_vue_vue_type_script_setup_true_lang_default.setup;
index_vue_vue_type_script_setup_true_lang_default.setup = (props, ctx) => {
	const ssrContext = useSSRContext();
	(ssrContext.modules || (ssrContext.modules = /* @__PURE__ */ new Set())).add("pages/index.vue");
	return _sfc_setup ? _sfc_setup(props, ctx) : void 0;
};
var pages_default = index_vue_vue_type_script_setup_true_lang_default;

export { pages_default as default };
//# sourceMappingURL=pages-CWR4qdV0.mjs.map
