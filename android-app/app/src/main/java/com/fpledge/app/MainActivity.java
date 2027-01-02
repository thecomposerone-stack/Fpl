package com.fpledge.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

import java.util.Locale;

public class MainActivity extends Activity {

    private static final String FPL_ORIGIN = "https://fantasy.premierleague.com";

    private LocalAssetHttpServer localServer;
    private WebView webView;
    private LinearLayout errorOverlay;
    private TextView errorDetail;

    // Embedded lightweight FPL WebView browser overlay (no external browser)
    private LinearLayout fplOverlay;
    private WebView fplWebView;
    private ProgressBar fplProgressBar;
    private TextView fplStatusTitle;
    private EditText fplAddressBar;
    private Button fplBackNavBtn;
    private Button fplFwdNavBtn;
    private boolean fplSessionConnected = false;

    // Background FPL task: runs in the hidden WebView, which is shown only if login is needed
    private static final String TASK_SYNC = "sync";
    private static final String TASK_APPLY = "apply_lineup";
    private static final long TASK_TIMEOUT_MS = 30000L;
    private final Handler taskHandler = new Handler(Looper.getMainLooper());
    private final Runnable taskTimeout = () ->
            failFplTask("انتهت مهلة الاتصال بـ FPL. تأكد من الشبكة وحاول تاني.");
    private String pendingTask;
    // Held in memory only while signing in on the official page; never saved or sent elsewhere
    private String pendingEmail;
    private String pendingPassword;
    private String lastFplUrl = FPL_ORIGIN + "/my-team";
    private String pendingLineupJson = null;

    private Dialog authPopupDialog;
    private WebView authPopupWebView;
    private OnBackInvokedCallback backInvokedCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getWindow().setStatusBarColor(Color.parseColor("#0B0F14"));
        getWindow().setNavigationBarColor(Color.parseColor("#0B0F14"));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0B0F14"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#0B0F14"));
        configureMainWebViewSettings(webView.getSettings());

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        // Lightweight bridge for embedded FPL WebView + device capabilities
        webView.addJavascriptInterface(new FplEdgeNativeBridge(), "FplEdgeNative");
        webView.setWebViewClient(new MainWebViewClient());
        webView.setWebChromeClient(new MainWebChromeClient());

        fplOverlay = buildFplWebViewOverlay();
        fplOverlay.setVisibility(View.GONE);

        errorOverlay = buildErrorOverlay();
        errorOverlay.setVisibility(View.GONE);

        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(fplOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(errorOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);
        registerBackNavigation();

        // Check existing persisted FPL session cookies on startup
        fplSessionConnected = isFplConnected();

        try {
            localServer = new LocalAssetHttpServer(getAssets(), BuildConfig.DEFAULT_API_BASE_URL);
            localServer.start();
            webView.loadUrl(localServer.getBaseUrl() + "/");
        } catch (Exception e) {
            showError("Failed to start local runtime: " + e.getMessage());
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureMainWebViewSettings(WebSettings settings) {
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        // Keep WebView lean and secure
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setSupportZoom(false);

        // Remove "; wv" marker so Google/FPL auth flows succeed smoothly inside WebView
        String ua = settings.getUserAgentString();
        if (ua != null) {
            ua = ua.replace("; wv)", ")").replace("; wv", "").replaceAll("Version/\\d+\\.\\d+\\s*", "");
            settings.setUserAgentString(ua);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureFplWebViewSettings(WebSettings settings) {
        configureMainWebViewSettings(settings);
        settings.setSupportMultipleWindows(false);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
    }

    private LinearLayout buildFplWebViewOverlay() {
        float density = getResources().getDisplayMetrics().density;
        int padH = (int) (10 * density);
        int padV = (int) (8 * density);

        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setBackgroundColor(Color.parseColor("#0B0F14"));

        // Row 1: Return to app + Live status title + Live Sync button
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(Color.parseColor("#111827"));
        topBar.setPadding(padH, padV, padH, padV);

        Button backBtn = new Button(this);
        backBtn.setText("العودة");
        backBtn.setAllCaps(false);
        backBtn.setTextSize(12f);
        backBtn.setTypeface(null, Typeface.BOLD);
        backBtn.setTextColor(Color.parseColor("#E2E8F0"));
        GradientDrawable ghostBg = new GradientDrawable();
        ghostBg.setColor(Color.parseColor("#1E293B"));
        ghostBg.setCornerRadius(10 * density);
        backBtn.setBackground(ghostBg);
        int btnPadH = (int) (10 * density);
        backBtn.setPadding(btnPadH, 0, btnPadH, 0);
        backBtn.setMinimumHeight((int) (36 * density));
        backBtn.setMinimumWidth(0);
        backBtn.setOnClickListener(v -> closeFplOverlay());

        fplStatusTitle = new TextView(this);
        fplStatusTitle.setText("Fantasy Premier League");
        fplStatusTitle.setTextColor(Color.parseColor("#F3F4F6"));
        fplStatusTitle.setTextSize(12.5f);
        fplStatusTitle.setTypeface(null, Typeface.BOLD);
        fplStatusTitle.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        titleParams.setMargins(padH, 0, padH, 0);

        Button liveSyncBtn = new Button(this);
        liveSyncBtn.setText("سحب حي");
        liveSyncBtn.setAllCaps(false);
        liveSyncBtn.setTextSize(12f);
        liveSyncBtn.setTypeface(null, Typeface.BOLD);
        liveSyncBtn.setTextColor(Color.parseColor("#05140E"));
        GradientDrawable syncBg = new GradientDrawable();
        syncBg.setColor(Color.parseColor("#10B981"));
        syncBg.setCornerRadius(10 * density);
        liveSyncBtn.setBackground(syncBg);
        liveSyncBtn.setPadding(btnPadH, 0, btnPadH, 0);
        liveSyncBtn.setMinimumHeight((int) (36 * density));
        liveSyncBtn.setMinimumWidth(0);
        liveSyncBtn.setOnClickListener(v -> startFplTask(TASK_SYNC, null));

        topBar.addView(backBtn);
        topBar.addView(fplStatusTitle, titleParams);
        topBar.addView(liveSyncBtn);

        // Row 2: Simple Browser Navigation Controls + Editable Address Bar
        LinearLayout navBar = new LinearLayout(this);
        navBar.setOrientation(LinearLayout.HORIZONTAL);
        navBar.setGravity(Gravity.CENTER_VERTICAL);
        navBar.setBackgroundColor(Color.parseColor("#0F172A"));
        navBar.setPadding(padH, (int) (6 * density), padH, (int) (6 * density));

        fplBackNavBtn = makeBrowserIconBtn("‹", density, () -> {
            if (fplWebView != null && fplWebView.canGoBack()) fplWebView.goBack();
        });
        fplFwdNavBtn = makeBrowserIconBtn("›", density, () -> {
            if (fplWebView != null && fplWebView.canGoForward()) fplWebView.goForward();
        });
        Button reloadBtn = makeBrowserIconBtn("↻", density, () -> {
            if (fplWebView != null) fplWebView.reload();
        });

        fplAddressBar = new EditText(this);
        fplAddressBar.setText(FPL_ORIGIN + "/my-team");
        fplAddressBar.setSingleLine(true);
        fplAddressBar.setTextSize(11.5f);
        fplAddressBar.setTextColor(Color.parseColor("#E2E8F0"));
        fplAddressBar.setHintTextColor(Color.parseColor("#64748B"));
        fplAddressBar.setHint("fantasy.premierleague.com/...");
        fplAddressBar.setImeOptions(EditorInfo.IME_ACTION_GO);
        fplAddressBar.setTypeface(Typeface.MONOSPACE);
        GradientDrawable addrBg = new GradientDrawable();
        addrBg.setColor(Color.parseColor("#0B0F14"));
        addrBg.setStroke((int) density, Color.parseColor("#334155"));
        addrBg.setCornerRadius(8 * density);
        fplAddressBar.setBackground(addrBg);
        int addrPadH = (int) (10 * density);
        fplAddressBar.setPadding(addrPadH, (int) (6 * density), addrPadH, (int) (6 * density));
        LinearLayout.LayoutParams addrParams = new LinearLayout.LayoutParams(
                0, (int) (36 * density), 1f);
        addrParams.setMargins((int) (6 * density), 0, (int) (6 * density), 0);
        fplAddressBar.setOnEditorActionListener((v, actionId, event) -> {
            if (actionId == EditorInfo.IME_ACTION_GO || actionId == EditorInfo.IME_ACTION_DONE) {
                navigateFplAddressBar(v.getText().toString());
                return true;
            }
            return false;
        });

        navBar.addView(fplBackNavBtn);
        navBar.addView(fplFwdNavBtn);
        navBar.addView(fplAddressBar, addrParams);
        navBar.addView(reloadBtn);

        // Row 3: Quick Game Server Shortcuts
        HorizontalScrollView shortcutsScroll = new HorizontalScrollView(this);
        shortcutsScroll.setHorizontalScrollBarEnabled(false);
        shortcutsScroll.setBackgroundColor(Color.parseColor("#0B0F14"));
        LinearLayout shortcutsRow = new LinearLayout(this);
        shortcutsRow.setOrientation(LinearLayout.HORIZONTAL);
        shortcutsRow.setPadding(padH, (int) (4 * density), padH, (int) (6 * density));
        shortcutsRow.addView(makeShortcutBtn("فريقي", FPL_ORIGIN + "/my-team", density));
        shortcutsRow.addView(makeShortcutBtn("التبديلات", FPL_ORIGIN + "/transfers", density));
        shortcutsRow.addView(makeShortcutBtn("المباريات", FPL_ORIGIN + "/fixtures", density));
        shortcutsRow.addView(makeShortcutBtn("تسجيل الدخول", FPL_ORIGIN + "/", density));
        shortcutsRow.addView(makeShortcutBtn("API فريقي", FPL_ORIGIN + "/api/me/", density));
        shortcutsScroll.addView(shortcutsRow);

        // Simple thin horizontal progress bar
        fplProgressBar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        fplProgressBar.setMax(100);
        fplProgressBar.setProgress(0);
        fplProgressBar.setVisibility(View.GONE);
        LinearLayout.LayoutParams barParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, (int) (3 * density));

        // keep the sign-in screen simple: no address bar or shortcut buttons
        navBar.setVisibility(View.GONE);
        shortcutsScroll.setVisibility(View.GONE);

        container.addView(topBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        container.addView(navBar, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        container.addView(shortcutsScroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        container.addView(fplProgressBar, barParams);

        return container;
    }

    private Button makeBrowserIconBtn(String label, float density, Runnable onClick) {
        Button b = new Button(this);
        b.setText(label);
        b.setTextSize(16f);
        b.setTextColor(Color.parseColor("#CBD5E1"));
        b.setBackgroundColor(Color.TRANSPARENT);
        int w = (int) (34 * density);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(w, (int) (36 * density));
        b.setLayoutParams(lp);
        b.setPadding(0, 0, 0, 0);
        b.setMinimumWidth(0);
        b.setMinimumHeight(0);
        b.setOnClickListener(v -> onClick.run());
        return b;
    }

    private Button makeShortcutBtn(String label, String url, float density) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(11f);
        b.setTypeface(null, Typeface.BOLD);
        b.setTextColor(Color.parseColor("#CBD5E1"));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#161F2C"));
        bg.setStroke((int) density, Color.parseColor("#263244"));
        bg.setCornerRadius(8 * density);
        b.setBackground(bg);
        int px = (int) (10 * density);
        b.setPadding(px, 0, px, 0);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, (int) (30 * density));
        lp.setMargins(0, 0, (int) (6 * density), 0);
        b.setLayoutParams(lp);
        b.setMinimumWidth(0);
        b.setMinimumHeight(0);
        b.setOnClickListener(v -> {
            ensureFplWebViewCreated();
            lastFplUrl = url;
            if (fplAddressBar != null) fplAddressBar.setText(url);
            fplWebView.loadUrl(url);
        });
        return b;
    }

    private void navigateFplAddressBar(String rawInput) {
        if (rawInput == null) return;
        String trimmed = rawInput.trim();
        if (trimmed.isEmpty()) return;
        String candidate;
        if (trimmed.startsWith("/")) {
            candidate = FPL_ORIGIN + trimmed;
        } else if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
            candidate = "https://" + trimmed;
        } else {
            candidate = trimmed;
        }
        Uri uri = Uri.parse(candidate);
        if (!isFplDomain(uri)) {
            if (fplStatusTitle != null) {
                fplStatusTitle.setText("مسموح فقط بنطاق fantasy.premierleague.com");
            }
            return;
        }
        ensureFplWebViewCreated();
        lastFplUrl = candidate;
        fplWebView.loadUrl(candidate);
    }

    private void updateNavButtonsState() {
        if (fplWebView == null) return;
        if (fplBackNavBtn != null) {
            boolean can = fplWebView.canGoBack();
            fplBackNavBtn.setEnabled(can);
            fplBackNavBtn.setAlpha(can ? 1f : 0.35f);
        }
        if (fplFwdNavBtn != null) {
            boolean can = fplWebView.canGoForward();
            fplFwdNavBtn.setEnabled(can);
            fplFwdNavBtn.setAlpha(can ? 1f : 0.35f);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void ensureFplWebViewCreated() {
        if (fplWebView != null) return;
        fplWebView = new WebView(this);
        fplWebView.setBackgroundColor(Color.parseColor("#0B0F14"));
        configureFplWebViewSettings(fplWebView.getSettings());

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(fplWebView, true);

        fplWebView.addJavascriptInterface(new FplSyncJsBridge(), "FplEdgeSync");

        fplWebView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.US);
                if (!"http".equals(scheme) && !"https".equals(scheme)) {
                    openExternalUri(uri);
                    return true;
                }
                // Keep ALL FPL & Premier League & auth domains strictly inside this WebView
                if (isFplDomain(uri) || isAuthDomain(uri)) {
                    return false;
                }
                openExternalUri(uri);
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                CookieManager.getInstance().flush();
                if (url != null) {
                    lastFplUrl = url;
                    if (fplAddressBar != null) fplAddressBar.setText(url);
                }
                updateNavButtonsState();
                if (pendingTask != null && isFplGameUrl(url)) {
                    runFplScript();
                } else if (pendingTask != null && url != null) {
                    // redirected to the official login page: show it so the user can sign in
                    String host = String.valueOf(Uri.parse(url).getHost());
                    if (url.startsWith("https://") && isLoginHost(host)) {
                        taskHandler.removeCallbacks(taskTimeout);
                        if (pendingPassword != null) {
                            runLoginScript();
                        } else {
                            fplOverlay.setVisibility(View.VISIBLE);
                        }
                    }
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && pendingTask != null) {
                    failFplTask("تعذر الوصول إلى FPL. تأكد من الشبكة وحاول تاني.");
                }
            }
        });

        fplWebView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (fplProgressBar == null) return;
                if (newProgress >= 100) {
                    fplProgressBar.setVisibility(View.GONE);
                } else {
                    fplProgressBar.setVisibility(View.VISIBLE);
                    fplProgressBar.setProgress(newProgress);
                }
            }
        });

        fplOverlay.addView(fplWebView, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
    }

    private void openFplOverlay(String targetUrl, String mode) {
        runOnUiThread(() -> {
            ensureFplWebViewCreated();
            String safeUrl = (targetUrl != null && isFplDomain(Uri.parse(targetUrl)))
                    ? targetUrl
                    : FPL_ORIGIN + "/my-team";
            lastFplUrl = safeUrl;
            if (fplAddressBar != null) fplAddressBar.setText(safeUrl);
            updateFplOverlayTitle(isFplConnected());
            fplOverlay.setVisibility(View.VISIBLE);
            // Login flows finish by themselves: sync once, then hide
            pendingTask = ("connect".equals(mode) || "relogin".equals(mode)) ? TASK_SYNC : null;
            pendingLineupJson = null;
            fplWebView.loadUrl(safeUrl);
        });
    }

    private boolean isLoginHost(String host) {
        return host != null && (host.equals("account.premierleague.com") || host.endsWith(".pingone.com"));
    }

    private void showLoginPage(String message) {
        taskHandler.removeCallbacks(taskTimeout);
        pendingEmail = null;
        pendingPassword = null;
        if (fplStatusTitle != null) fplStatusTitle.setText(message);
        fplOverlay.setVisibility(View.VISIBLE);
    }

    private void runLoginScript() {
        String script = "(async()=>{"
                + "if(window.__fplEdgeLogin)return;window.__fplEdgeLogin=true;"
                + "const E=" + JSONObject.quote(pendingEmail) + ",P=" + JSONObject.quote(pendingPassword) + ";"
                + "const B=window.FplEdgeSync,wait=()=>new Promise(r=>setTimeout(r,500));"
                + "const find=q=>[...document.querySelectorAll(q)].find(e=>e.offsetParent&&!e.disabled);"
                + "const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v);"
                + "el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));};"
                + "const send=el=>{const f=el.closest('form');const b=(f&&f.querySelector('button[type=submit],input[type=submit]'))"
                + "||find('button[type=submit],input[type=submit]');if(b)b.click();else if(f)f.requestSubmit();};"
                + "let emailSent=false;"
                + "for(let i=0;i<30;i++){await wait();"
                + "const u=find('input[type=email],input[name=username],input[name=email],#username');"
                + "const p=find('input[type=password]');"
                + "if(p){if(u)set(u,E);set(p,P);await wait();B.onPasswordSubmitted();send(p);"
                // still on this page after a while: wrong password or an extra check
                + "for(let k=0;k<24;k++)await wait();B.onLoginStuck();return;}"
                + "if(u&&!emailSent){set(u,E);await wait();send(u);emailSent=true;}}"
                + "B.onLoginStuck();})();";
        fplWebView.evaluateJavascript(script, null);
    }

    // Logged-out game page: press its own sign-in button
    private void openSignInFromGamePage() {
        fplWebView.evaluateJavascript("(async()=>{for(let i=0;i<20;i++){"
                + "const b=[...document.querySelectorAll('a,button')].find(e=>e.offsetParent&&/^\\s*(sign|log)\\s?in\\s*$/i.test(e.textContent));"
                + "if(b){b.click();await new Promise(r=>setTimeout(r,8000));break;}"
                + "await new Promise(r=>setTimeout(r,500));}"
                + "window.FplEdgeSync.onLoginStuck();})();", null);
    }

    private boolean isFplGameUrl(String url) {
        return url != null && "fantasy.premierleague.com".equals(Uri.parse(url).getHost());
    }

    private void startFplTask(String task, String picksJson) {
        runOnUiThread(() -> {
            ensureFplWebViewCreated();
            pendingTask = task;
            pendingLineupJson = picksJson;
            // INVISIBLE (not GONE): the page keeps a size and runs, but takes no touches
            if (fplOverlay.getVisibility() != View.VISIBLE) fplOverlay.setVisibility(View.INVISIBLE);
            taskHandler.removeCallbacks(taskTimeout);
            taskHandler.postDelayed(taskTimeout, TASK_TIMEOUT_MS);
            if (isFplGameUrl(fplWebView.getUrl())) {
                runFplScript();
            } else {
                fplWebView.loadUrl(FPL_ORIGIN + "/my-team");
            }
        });
    }

    private void finishFplTask() {
        taskHandler.removeCallbacks(taskTimeout);
        pendingTask = null;
        pendingLineupJson = null;
        pendingEmail = null;
        pendingPassword = null;
    }

    private void failFplTask(String message) {
        runOnUiThread(() -> {
            if (pendingTask == null) return;
            String task = pendingTask;
            finishFplTask();
            sendActionResult(task, false, message);
            closeFplOverlay();
        });
    }

    private void sendActionResult(String action, boolean ok, String message) {
        if (webView == null) return;
        String payload = "{\"action\":" + JSONObject.quote(action)
                + ",\"ok\":" + ok
                + ",\"message\":" + JSONObject.quote(message) + "}";
        webView.evaluateJavascript("window.__onFplNativeActionResult && window.__onFplNativeActionResult(" + payload + ");", null);
    }

    private void runFplScript() {
        if (fplWebView == null || pendingTask == null) return;
        boolean apply = TASK_APPLY.equals(pendingTask);
        String picks = apply ? JSONObject.quote(pendingLineupJson) : "null";
        // Uses the token the official FPL page stored after the user's own login.
        // The token is only sent back to fantasy.premierleague.com and never leaves the page.
        String script = "(async()=>{"
                + "if(window.__fplEdgeBusy)return;window.__fplEdgeBusy=true;"
                + "const B=window.FplEdgeSync,TASK=" + JSONObject.quote(pendingTask) + ",PICKS=" + picks + ";"
                + "const token=()=>{for(const s of [localStorage,sessionStorage]){for(let i=0;i<s.length;i++){"
                + "const k=s.key(i);if(!k||!k.startsWith('oidc.user:'))continue;"
                + "try{const u=JSON.parse(s.getItem(k));"
                + "if(u&&u.access_token&&(!u.expires_at||u.expires_at*1000>Date.now()+30000))return u.access_token;}catch(e){}}}return null;};"
                + "try{"
                // give the page a few seconds to restore or silently renew the session
                + "let t=token();for(let i=0;!t&&i<16;i++){await new Promise(r=>setTimeout(r,500));t=token();}"
                + "if(!t){B.onNeedLogin();return;}"
                + "const j=async(u,opt={})=>{const r=await fetch(u,{...opt,cache:'no-store',credentials:'include',"
                + "headers:{...(opt.headers||{}),'X-API-Authorization':'Bearer '+t}});"
                + "if(!r.ok){const e=new Error('status');e.status=r.status;throw e;}return r.json();};"
                + "const me=await j('/api/me/');const eid=me&&me.player&&me.player.entry;"
                + "if(!eid){B.onNeedLogin();return;}"
                + "const mine=await j('/api/my-team/'+eid+'/');"
                + "if(TASK==='apply_lineup'){"
                // FPL wants slots ordered GK, DEF, MID, FWD, with the reserve keeper at slot 12
                + "const boot=await j('/api/bootstrap-static/');"
                + "const type=new Map(boot.elements.map(e=>[e.id,e.element_type]));"
                + "const raw=JSON.parse(PICKS).sort((a,b)=>a.position-b.position);"
                + "const xi=raw.slice(0,11).sort((a,b)=>type.get(a.element)-type.get(b.element));"
                + "const bench=raw.slice(11).sort((a,b)=>(type.get(b.element)===1)-(type.get(a.element)===1));"
                + "const picks=[...xi,...bench].map((p,i)=>({...p,position:i+1}));"
                // keep a team chip (bench boost, triple captain) that is already active
                + "const chip=(mine.chips||[]).find(c=>c.status_for_entry==='active'&&c.chip_type==='team');"
                + "await j('/api/my-team/'+eid+'/',{method:'POST',headers:{'Content-Type':'application/json'},"
                + "body:JSON.stringify({picks,chip:chip?chip.name:null})});"
                // read back to confirm FPL really saved it
                + "const now=await j('/api/my-team/'+eid+'/');"
                + "const key=a=>a.map(p=>[p.element,p.position,!!p.is_captain,!!p.is_vice_captain].join(':')).sort().join();"
                + "const same=key(now.picks||[])===key(picks);"
                + "B.onActionResult(TASK,same,same?'تم رفع التشكيلة وتأكدنا إنها اتحفظت.':'ما تأكد حفظ التشكيلة. راجعها في FPL.');"
                + "return;}"
                + "const entry=await j('/api/entry/'+eid+'/');const gw=entry.current_event||1;"
                + "const tr=mine.transfers;const ft=tr&&typeof tr.limit==='number'?Math.max(1,tr.limit-(tr.made||0)):1;"
                + "const [hist,gwPicks]=await Promise.all([j('/api/entry/'+eid+'/history/'),j('/api/entry/'+eid+'/event/'+gw+'/picks/')]);"
                + "const chip=(mine.chips||[]).find(c=>c.status_for_entry==='active');"
                + "const live={...gwPicks,picks:mine.picks,active_chip:chip?chip.name:null,"
                + "entry_history:{...gwPicks.entry_history,bank:tr&&tr.bank,value:tr&&tr.value}};"
                + "B.onBundleCaptured(JSON.stringify({entry,historyPayload:hist,picksPayload:live,freeTransfersEstimate:ft}));"
                + "}catch(err){const s=err&&err.status;"
                + "if(s===401){B.onNeedLogin();return;}"
                + "B.onActionResult(TASK,false,s===403||s===429?'FPL رفض الطلب حالياً. افتح المتصفح الحي وتأكد من دخولك.'"
                + ":TASK==='apply_lineup'&&s===400?'FPL رفض التشكيلة. اسحب التشكيلة الحية أولاً ثم عدّل.'"
                + ":'تعذر الاتصال الحي. حاول تاني.');"
                + "}finally{window.__fplEdgeBusy=false;}})();";
        fplWebView.evaluateJavascript(script, null);
    }

    private class FplSyncJsBridge {
        @JavascriptInterface
        public void onNeedLogin() {
            runOnUiThread(() -> {
                if (pendingTask == null || !isFplGameUrl(fplWebView.getUrl())) return;
                // Keep the task: it continues when the page reloads after login
                taskHandler.removeCallbacks(taskTimeout);
                setFplConnected(false);
                if (pendingPassword == null) {
                    fplOverlay.setVisibility(View.VISIBLE);
                }
                openSignInFromGamePage();
                if (pendingPassword != null) return;
                if (fplStatusTitle != null) fplStatusTitle.setText("سجّل دخولك، ثم اضغط سحب حي");
                fplOverlay.setVisibility(View.VISIBLE);
            });
        }

        @JavascriptInterface
        public void onPasswordSubmitted() {
            runOnUiThread(() -> {
                pendingEmail = null;
                pendingPassword = null;
            });
        }

        @JavascriptInterface
        public void onLoginStuck() {
            runOnUiThread(() -> {
                if (pendingTask == null) return;
                showLoginPage("أكمل الدخول من الصفحة");
            });
        }

        @JavascriptInterface
        public void onBundleCaptured(String rawJson) {
            if (rawJson == null || rawJson.isEmpty()) return;
            runOnUiThread(() -> {
                if (pendingTask == null || !isFplGameUrl(fplWebView.getUrl())) return;
                finishFplTask();
                String safeJson = JSONObject.quote(rawJson);
                String js = "window.__onFplNativeBundleReceived && window.__onFplNativeBundleReceived(JSON.parse(" + safeJson + "));";
                if (webView != null) webView.evaluateJavascript(js, null);
                setFplConnected(true);
                closeFplOverlay();
            });
        }

        @JavascriptInterface
        public void onActionResult(String action, boolean ok, String message) {
            runOnUiThread(() -> {
                if (pendingTask == null || !isFplGameUrl(fplWebView.getUrl())) return;
                finishFplTask();
                sendActionResult(action == null ? TASK_SYNC : action, ok, message == null ? "" : message);
                if (ok) setFplConnected(true);
                closeFplOverlay();
            });
        }
    }

    private void closeFplOverlay() {
        runOnUiThread(() -> {
            finishFplTask();
            CookieManager.getInstance().flush();
            fplOverlay.setVisibility(View.GONE);
        });
    }

    private void updateFplOverlayTitle(boolean connected) {
        if (fplStatusTitle == null) return;
        fplStatusTitle.setText(connected ? "متصل بحساب FPL" : "تسجيل الدخول إلى FPL");
    }

    private boolean isFplDomain(Uri uri) {
        if (uri == null || uri.getHost() == null) return false;
        String lower = uri.getHost().toLowerCase(Locale.US);
        return lower.equals("fantasy.premierleague.com")
                || lower.endsWith(".premierleague.com")
                || lower.equals("premierleague.com")
                || lower.endsWith(".pingone.com")
                || lower.endsWith(".pingidentity.com");
    }

    private boolean isAuthDomain(Uri uri) {
        if (uri == null || uri.getHost() == null) return false;
        String lower = uri.getHost().toLowerCase(Locale.US);
        return lower.equals("accounts.google.com")
                || lower.endsWith(".google.com")
                || lower.endsWith(".googleapis.com")
                || lower.endsWith(".gstatic.com")
                || lower.endsWith(".firebaseapp.com")
                || lower.endsWith(".web.app")
                || lower.endsWith(".apple.com")
                || lower.endsWith(".facebook.com");
    }

    private boolean isFplTeamPage(String url) {
        if (url == null) return false;
        String lower = url.toLowerCase(Locale.US);
        return lower.contains("fantasy.premierleague.com/my-team")
                || lower.contains("fantasy.premierleague.com/transfers")
                || lower.contains("fantasy.premierleague.com/entry/");
    }

    private boolean isFplConnected() {
        return getSharedPreferences("fpl_session", MODE_PRIVATE).getBoolean("connected", false);
    }

    private void setFplConnected(boolean connected) {
        boolean changed = connected != isFplConnected();
        getSharedPreferences("fpl_session", MODE_PRIVATE).edit().putBoolean("connected", connected).apply();
        fplSessionConnected = connected;
        updateFplOverlayTitle(connected);
        if (changed) notifyJsSessionChanged(connected, lastFplUrl);
    }

    private void notifyJsSessionChanged(boolean connected, String url) {
        if (webView == null) return;
        String safeUrl = url == null ? "" : url.replace("'", "");
        String js = "window.__onFplNativeSessionChanged && window.__onFplNativeSessionChanged({"
                + "connected:" + connected + ","
                + "url:'" + safeUrl + "'"
                + "});";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private boolean isLowPowerDevice() {
        try {
            ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                long totalRamMb = mi.totalMem / (1024L * 1024L);
                if (totalRamMb > 0 && totalRamMb <= 4200) {
                    return true;
                }
            }
            return Runtime.getRuntime().availableProcessors() <= 4;
        } catch (Exception ignored) {
            return false;
        }
    }

    private class FplEdgeNativeBridge {
        @JavascriptInterface
        public void setSystemTheme(boolean light) {
            runOnUiThread(() -> {
                int color = Color.parseColor(light ? "#F3F1EC" : "#10141C");
                getWindow().setStatusBarColor(color);
                getWindow().setNavigationBarColor(color);
                ((View) webView.getParent()).setBackgroundColor(color);
                webView.setBackgroundColor(color);
                // dark status bar icons on the day theme
                int flags = light
                    ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                    : 0;
                getWindow().getDecorView().setSystemUiVisibility(flags);
            });
        }

        @JavascriptInterface
        public void openFplWebView(String url, String mode) {
            openFplOverlay(url, mode);
        }

        @JavascriptInterface
        public void closeFplWebView() {
            closeFplOverlay();
        }

        @JavascriptInterface
        public String getFplSessionStatus() {
            boolean connected = isFplConnected();
            String safeUrl = lastFplUrl == null ? "" : lastFplUrl.replace("\"", "");
            return "{\"connected\":" + connected + ",\"lastUrl\":\"" + safeUrl + "\"}";
        }

        @JavascriptInterface
        public void clearFplSession() {
            runOnUiThread(() -> {
                finishFplTask();
                WebStorage.getInstance().deleteOrigin(FPL_ORIGIN);
                WebStorage.getInstance().deleteOrigin("https://account.premierleague.com");
                if (fplWebView != null) {
                    fplOverlay.removeView(fplWebView);
                    fplWebView.destroy();
                    fplWebView = null;
                }
                fplOverlay.setVisibility(View.GONE);
                CookieManager cm = CookieManager.getInstance();
                cm.removeAllCookies(val -> {
                    cm.flush();
                    setFplConnected(false);
                });
            });
        }

        @JavascriptInterface
        public boolean isLowPower() {
            return isLowPowerDevice();
        }

        @JavascriptInterface
        public void loginFpl(String email, String password) {
            if (email == null || email.isEmpty() || password == null || password.isEmpty()) return;
            runOnUiThread(() -> {
                // Start clean ONLY for FPL origins so Google/Firebase sessions in the shared WebView stay intact
                finishFplTask();
                WebStorage.getInstance().deleteOrigin(FPL_ORIGIN);
                WebStorage.getInstance().deleteOrigin("https://account.premierleague.com");
                if (fplWebView != null) {
                    fplOverlay.removeView(fplWebView);
                    fplWebView.destroy();
                    fplWebView = null;
                }
                expireFplCookiesOnly();
                pendingEmail = email;
                pendingPassword = password;
                startFplTask(TASK_SYNC, null);
            });
        }

        private void expireFplCookiesOnly() {
            CookieManager cm = CookieManager.getInstance();
            String[] origins = new String[] {
                FPL_ORIGIN,
                "https://account.premierleague.com",
                "https://users.premierleague.com"
            };
            for (String origin : origins) {
                String raw = cm.getCookie(origin);
                if (raw == null || raw.isEmpty()) continue;
                String[] parts = raw.split(";");
                for (String part : parts) {
                    int eq = part.indexOf('=');
                    if (eq <= 0) continue;
                    String name = part.substring(0, eq).trim();
                    if (name.isEmpty()) continue;
                    cm.setCookie(origin, name + "=; Max-Age=0; Path=/; Secure");
                    cm.setCookie(origin, name + "=; Max-Age=0; Domain=.premierleague.com; Path=/; Secure");
                }
            }
            cm.flush();
        }

        @JavascriptInterface
        public void syncLiveSquadFromFpl() {
            startFplTask(TASK_SYNC, null);
        }

        @JavascriptInterface
        public void applyLiveLineupInFpl(String picksJson) {
            if (picksJson == null || picksJson.isEmpty()) return;
            startFplTask(TASK_APPLY, picksJson);
        }
    }

    private LinearLayout buildErrorOverlay() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.parseColor("#0B0F14"));
        int pad = (int) (24 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("FPL EDGE");
        title.setTextColor(Color.parseColor("#10B981"));
        title.setTextSize(22f);
        title.setGravity(Gravity.CENTER);

        errorDetail = new TextView(this);
        errorDetail.setTextColor(Color.parseColor("#CBD5E1"));
        errorDetail.setTextSize(14f);
        errorDetail.setGravity(Gravity.CENTER);
        errorDetail.setPadding(0, pad / 2, 0, pad);

        Button retryBtn = new Button(this);
        retryBtn.setText("إعادة المحاولة");
        retryBtn.setTextColor(Color.parseColor("#05140E"));
        retryBtn.setBackgroundColor(Color.parseColor("#10B981"));
        retryBtn.setOnClickListener(v -> {
            errorOverlay.setVisibility(View.GONE);
            if (localServer != null) {
                webView.loadUrl(localServer.getBaseUrl() + "/");
            } else {
                webView.reload();
            }
        });

        box.addView(title);
        box.addView(errorDetail);
        box.addView(retryBtn);
        return box;
    }

    private void showError(String message) {
        runOnUiThread(() -> {
            errorDetail.setText(message);
            errorOverlay.setVisibility(View.VISIBLE);
        });
    }

    private boolean isInAppOrigin(Uri uri) {
        if (uri == null) return false;
        String host = uri.getHost();
        if (host == null) return false;
        String lower = host.toLowerCase(Locale.US);
        if ("localhost".equals(lower) || "127.0.0.1".equals(lower)) {
            return true;
        }
        return isAuthDomain(uri) || lower.endsWith(".run.app");
    }

    private void openExternalUri(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            startActivity(intent);
        } catch (ActivityNotFoundException ignored) {
        }
    }

    private class MainWebViewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.US);
            if ("http".equals(scheme) || "https".equals(scheme)) {
                // Never escape fantasy.premierleague.com to external browser
                if (isFplDomain(uri)) {
                    openFplOverlay(uri.toString(), "browse");
                    return true;
                }
                if (isInAppOrigin(uri)) {
                    return false;
                }
                openExternalUri(uri);
                return true;
            }
            openExternalUri(uri);
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) {
                CharSequence desc = error.getDescription();
                showError("تعذر تحميل التطبيق (" + (desc != null ? desc : error.getErrorCode()) + ")");
            }
        }
    }

    private class MainWebChromeClient extends WebChromeClient {
        @SuppressLint("SetJavaScriptEnabled")
        @Override
        public boolean onCreateWindow(
                WebView view,
                boolean isDialog,
                boolean isUserGesture,
                Message resultMsg
        ) {
            closePopupDialog();

            authPopupDialog = new Dialog(MainActivity.this, android.R.style.Theme_DeviceDefault_NoActionBar);
            authPopupWebView = new WebView(MainActivity.this);
            authPopupWebView.setBackgroundColor(Color.parseColor("#0B0F14"));
            configureMainWebViewSettings(authPopupWebView.getSettings());

            CookieManager cookies = CookieManager.getInstance();
            cookies.setAcceptCookie(true);
            cookies.setAcceptThirdPartyCookies(authPopupWebView, true);

            authPopupWebView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                    Uri uri = req.getUrl();
                    if (isFplDomain(uri)) {
                        closePopupDialog();
                        openFplOverlay(uri.toString(), "browse");
                        return true;
                    }
                    if (isInAppOrigin(uri)) {
                        return false;
                    }
                    openExternalUri(uri);
                    return true;
                }
            });

            authPopupWebView.setWebChromeClient(new WebChromeClient() {
                @Override
                public void onCloseWindow(WebView window) {
                    closePopupDialog();
                }
            });

            authPopupDialog.setContentView(authPopupWebView, new ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT));
            authPopupDialog.setOnDismissListener(d -> destroyPopupWebView());
            authPopupDialog.show();

            WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
            transport.setWebView(authPopupWebView);
            resultMsg.sendToTarget();
            return true;
        }

        @Override
        public void onCloseWindow(WebView window) {
            closePopupDialog();
        }
    }

    private void closePopupDialog() {
        if (authPopupDialog != null && authPopupDialog.isShowing()) {
            authPopupDialog.dismiss();
        }
        destroyPopupWebView();
    }

    private void destroyPopupWebView() {
        if (authPopupWebView != null) {
            authPopupWebView.stopLoading();
            authPopupWebView.destroy();
            authPopupWebView = null;
        }
        authPopupDialog = null;
    }

    private void registerBackNavigation() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backInvokedCallback = () -> {
                if (fplOverlay != null && fplOverlay.getVisibility() == View.VISIBLE) {
                    if (fplWebView != null && fplWebView.canGoBack()) {
                        fplWebView.goBack();
                    } else {
                        closeFplOverlay();
                    }
                } else if (authPopupDialog != null && authPopupDialog.isShowing()) {
                    closePopupDialog();
                } else if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    finish();
                }
            };
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    backInvokedCallback);
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (fplOverlay != null && fplOverlay.getVisibility() == View.VISIBLE) {
            if (fplWebView != null && fplWebView.canGoBack()) {
                fplWebView.goBack();
            } else {
                closeFplOverlay();
            }
        } else if (authPopupDialog != null && authPopupDialog.isShowing()) {
            closePopupDialog();
        } else if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onPause() {
        CookieManager.getInstance().flush();
        if (fplWebView != null) fplWebView.onPause();
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        if (fplWebView != null) fplWebView.onResume();
        boolean nowConnected = isFplConnected();
        if (nowConnected != fplSessionConnected) {
            fplSessionConnected = nowConnected;
            notifyJsSessionChanged(nowConnected, lastFplUrl);
        }
    }

    @Override
    protected void onDestroy() {
        closePopupDialog();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && backInvokedCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backInvokedCallback);
        }
        if (localServer != null) {
            localServer.stop();
        }
        if (fplWebView != null) {
            fplWebView.destroy();
            fplWebView = null;
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
