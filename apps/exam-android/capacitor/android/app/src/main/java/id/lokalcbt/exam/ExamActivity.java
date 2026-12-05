package id.lokalcbt.exam;

import android.annotation.SuppressLint;
import android.app.ActivityManager;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import java.net.URI;

public class ExamActivity extends AppCompatActivity {
    private static final String USER_AGENT = "LokalCBTExamAndroid/1.0";
    private WebView web;
    private FrameLayout content;
    private View fullScreen;
    private WebChromeClient.CustomViewCallback fullScreenCallback;
    private boolean requestPinning;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        URI address;
        try {
            String raw = getIntent().getStringExtra("address");
            if (raw == null) throw new IllegalArgumentException();
            address = ServerAddress.parse(raw);
        } catch (IllegalArgumentException error) {
            finish();
            return;
        }
        URI origin = ServerAddress.origin(address);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        content = new FrameLayout(this);
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            int types = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime();
            androidx.core.graphics.Insets padding = insets.getInsets(types);
            view.setPadding(padding.left, padding.top, padding.right, padding.bottom);
            return insets;
        });
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " " + USER_AGENT);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                try {
                    URI destination = URI.create(request.getUrl().toString());
                    return !origin.equals(ServerAddress.origin(destination))
                        || (request.isForMainFrame() && !destination.getPath().startsWith("/ujian/"));
                } catch (IllegalArgumentException error) {
                    return true;
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && !isFinishing()) {
                    new AlertDialog.Builder(ExamActivity.this)
                        .setMessage("Server ujian tidak dapat dibuka. Periksa alamat dan jaringan sekolah.")
                        .setPositiveButton("Kembali", (dialog, which) -> finish())
                        .setCancelable(false)
                        .show();
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullScreen != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                fullScreen = view;
                fullScreenCallback = callback;
                web.setVisibility(View.INVISIBLE);
                content.addView(view, new FrameLayout.LayoutParams(-1, -1));
            }

            @Override
            public void onHideCustomView() {
                hideFullScreen();
            }
        });
        content.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(content);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (fullScreen != null) {
                    hideFullScreen();
                    return;
                }
                if (getSystemService(ActivityManager.class).getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE)
                    return;
                new AlertDialog.Builder(ExamActivity.this)
                    .setMessage("Kembali ke layar alamat server?")
                    .setNegativeButton("Lanjut ujian", null)
                    .setPositiveButton("Kembali", (dialog, which) -> finish())
                    .show();
            }
        });
        if (state == null || web.restoreState(state) == null) web.loadUrl(address.toString());
        requestPinning = state == null;
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && requestPinning && !isFinishing()) {
            requestPinning = false;
            startLockTask();
        }
    }

    private void hideFullScreen() {
        if (fullScreen == null) return;
        content.removeView(fullScreen);
        fullScreen = null;
        web.setVisibility(View.VISIBLE);
        fullScreenCallback.onCustomViewHidden();
        fullScreenCallback = null;
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        if (web != null) web.saveState(state);
        super.onSaveInstanceState(state);
    }

    @Override
    protected void onPause() {
        if (web != null) {
            web.evaluateJavascript("window.dispatchEvent(new Event('lokalcbt:android-exit'))", null);
            web.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            hideFullScreen();
            content.removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}
