package kg.shashki.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Build;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebChromeClient;
import java.io.IOException;
import java.util.Set;
import java.util.HashSet;
import java.util.Arrays;

public class MainActivity extends Activity {
    private static final String HOST = "shashki.local";
    private static final Set<String> ASSETS = new HashSet<>(Arrays.asList(
        "/index.html", "/bot.js", "/rules.js", "/socket.io/socket.io.js"
    ));

    public final class RoomSharing {
        @JavascriptInterface
        public void code(String code) {
            if (code == null || !code.matches("[0-9]{6}")) return;
            runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, "Shashki KG — оюн коду: " + code);
                startActivity(Intent.createChooser(send, "Кодду бөлүшүү"));
            });
        }
    }

    @Override public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        WebView web = new WebView(this);
        setContentView(web);
        if (Build.VERSION.SDK_INT >= 35) {
            web.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        web.addJavascriptInterface(new RoomSharing(), "AndroidShare");
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (!HOST.equals(request.getUrl().getHost())) return null;
                String path = request.getUrl().getPath();
                if (path == null || !ASSETS.contains(path)) return null;
                String mime = path.endsWith(".js") ? "application/javascript" : "text/html";
                try {
                    return new WebResourceResponse(mime, "UTF-8", getAssets().open(path.substring(1)));
                } catch (IOException unavailable) {
                    return null;
                }
            }
        });
        web.loadUrl("https://" + HOST + "/index.html");
    }
}
