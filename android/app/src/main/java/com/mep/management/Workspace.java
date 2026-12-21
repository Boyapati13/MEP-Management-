package com.mep.management;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.URI;

@CapacitorPlugin(name = "Workspace")
public class Workspace extends Plugin {
    @PluginMethod public void open(PluginCall call) {
        try {
            URI url = URI.create(call.getString("origin", ""));
            if (!"https".equals(url.getScheme()) || url.getHost() == null ||
                url.getUserInfo() != null || !url.getPath().isEmpty() ||
                url.getQuery() != null || url.getFragment() != null) {
                call.reject("HTTPS origin required");
                return;
            }
            // Keep remote content outside the privileged Capacitor WebView.
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url.resolve("/fieldhub").toString())));
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Unable to open workspace");
        }
    }
}
