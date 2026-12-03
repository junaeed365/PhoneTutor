package com.phonetutor.planner;

import android.content.Context;
import android.net.Uri;
import android.webkit.MimeTypeMap;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;

final class LocalPage extends WebViewClient {
    static final String HOST = "appassets.androidplatform.net";
    static final String START = "https://" + HOST + "/index.html";
    private final Context context;

    LocalPage(Context context) { this.context = context; }

    @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        return true; // Navigation is handled by app controls and the OS link viewer.
    }

    @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        Uri uri = request.getUrl();
        String path = uri.getPath();
        if ("https".equals(uri.getScheme()) && HOST.equals(uri.getAuthority()) && "GET".equals(request.getMethod())
            && path != null && path.matches("/[a-zA-Z0-9_./@-]+") && !path.contains("..") && !path.contains("//")) {
            try {
                InputStream input = context.getAssets().open(path.substring(1));
                String ext = MimeTypeMap.getFileExtensionFromUrl(uri.toString());
                String mime = switch (ext) {
                    case "mjs", "js" -> "application/javascript";
                    case "svg" -> "image/svg+xml";
                    case "css" -> "text/css";
                    case "woff2" -> "font/woff2";
                    default -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                };
                return new WebResourceResponse(mime == null ? "application/octet-stream" : mime, null, 200, "OK",
                    Collections.singletonMap("X-Content-Type-Options", "nosniff"), input);
            } catch (IOException ignored) { /* fall through to a local 404 */ }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not found", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }
}
