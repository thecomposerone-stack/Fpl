package com.fpledge.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Dialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import java.util.Locale;

public class MainActivity extends Activity {

    private LocalAssetHttpServer localServer;
    private WebView webView;
    private LinearLayout errorOverlay;
    private TextView errorDetail;
    private Dialog authPopupDialog;
    private WebView authPopupWebView;
    private OnBackInvokedCallback backInvokedCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        getWindow().setStatusBarColor(Color.parseColor("#070B14"));
        getWindow().setNavigationBarColor(Color.parseColor("#070B14"));

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#070B14"));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#070B14"));
        configureWebViewSettings(webView.getSettings());

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new MainWebViewClient());
        webView.setWebChromeClient(new MainWebChromeClient());

        errorOverlay = buildErrorOverlay();
        errorOverlay.setVisibility(View.GONE);

        root.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        root.addView(errorOverlay, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);
        registerBackNavigation();

        try {
            localServer = new LocalAssetHttpServer(getAssets(), BuildConfig.DEFAULT_API_BASE_URL);
            localServer.start();
            webView.loadUrl(localServer.getBaseUrl() + "/");
        } catch (Exception e) {
            showError("Failed to start local runtime: " + e.getMessage());
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebViewSettings(WebSettings settings) {
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        // Remove "; wv" marker so Google Sign-In OAuth popups succeed cleanly inside WebView
        String ua = settings.getUserAgentString();
        if (ua != null) {
            ua = ua.replace("; wv)", ")").replace("; wv", "").replaceAll("Version/\\d+\\.\\d+\\s*", "");
            settings.setUserAgentString(ua);
        }
    }

    private LinearLayout buildErrorOverlay() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.parseColor("#070B14"));
        int pad = (int) (24 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("FPL EDGE");
        title.setTextColor(Color.parseColor("#00E59B"));
        title.setTextSize(22f);
        title.setGravity(Gravity.CENTER);

        errorDetail = new TextView(this);
        errorDetail.setTextColor(Color.parseColor("#CBD5E1"));
        errorDetail.setTextSize(14f);
        errorDetail.setGravity(Gravity.CENTER);
        errorDetail.setPadding(0, pad / 2, 0, pad);

        Button retryBtn = new Button(this);
        retryBtn.setText("إعادة المحاولة");
        retryBtn.setTextColor(Color.parseColor("#03150E"));
        retryBtn.setBackgroundColor(Color.parseColor("#00E59B"));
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
        return lower.equals("accounts.google.com")
                || lower.endsWith(".google.com")
                || lower.endsWith(".googleapis.com")
                || lower.endsWith(".gstatic.com")
                || lower.endsWith(".firebaseapp.com")
                || lower.endsWith(".web.app")
                || lower.endsWith(".run.app");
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
            authPopupWebView.setBackgroundColor(Color.parseColor("#070B14"));
            configureWebViewSettings(authPopupWebView.getSettings());

            CookieManager cookies = CookieManager.getInstance();
            cookies.setAcceptCookie(true);
            cookies.setAcceptThirdPartyCookies(authPopupWebView, true);

            authPopupWebView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest req) {
                    Uri uri = req.getUrl();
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
                if (authPopupDialog != null && authPopupDialog.isShowing()) {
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
        if (authPopupDialog != null && authPopupDialog.isShowing()) {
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
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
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
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
