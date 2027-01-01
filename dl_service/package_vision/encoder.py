import hashlib
import math

import cv2
import numpy as np
import torch
import torch.nn.functional as F
from torch import nn

from .assets import CHECK, MODELS, W


class Encoder:
    def __init__(self, device):
        if hashlib.sha256(W.read_bytes()).hexdigest() != CHECK:
            raise ValueError("unexpected weights")
        self.device = torch.device(device)
        self.w = torch.load(W, weights_only=True, map_location=self.device)
        self.cache = {}
        self.mu = torch.tensor([0.485, 0.456, 0.406], device=device).reshape(1, 3, 1, 1)
        self.sd = torch.tensor([0.229, 0.224, 0.225], device=device).reshape(1, 3, 1, 1)

    def pos(self, n):
        if n not in self.cache:
            z = self.w["pos_embed"]
            p = z[:, 1:].reshape(1, 37, 37, 384).permute(0, 3, 1, 2)
            if n != 37:
                p = F.interpolate(
                    p,
                    scale_factor=((n + 0.1) / 37,) * 2,
                    mode="bicubic",
                    align_corners=False,
                )
            self.cache[n] = torch.cat(
                [z[:, :1, :], p.flatten(2).transpose(1, 2)], dim=1
            )
        return self.cache[n]

    @torch.inference_mode()
    def __call__(self, batch):
        x = torch.as_tensor(batch, device=self.device).permute(0, 3, 1, 2).float() / 255
        x = (x - self.mu) / self.sd
        n = x.shape[0]
        w = self.w

        def ln(x, p):
            return F.layer_norm(x, (384,), w[p + ".weight"], w[p + ".bias"], eps=1e-6)

        def fc(x, p):
            return F.linear(x, w[p + ".weight"], w[p + ".bias"])

        with torch.autocast(
            device_type=self.device.type,
            dtype=torch.float16,
            enabled=self.device.type == "cuda",
        ):
            x = F.conv2d(
                x, w["patch_embed.proj.weight"], w["patch_embed.proj.bias"], stride=14
            )
            pos = self.pos(x.shape[-1])
            x = (
                torch.cat(
                    (w["cls_token"].expand(n, -1, -1), x.flatten(2).transpose(1, 2)),
                    dim=1,
                )
                + pos
            )
            for i in range(12):
                p = "blocks." + str(i) + "."
                q, k, v = (
                    fc(ln(x, p + "norm1"), p + "attn.qkv")
                    .reshape(n, x.shape[1], 3, 6, 64)
                    .permute(2, 0, 3, 1, 4)
                    .unbind(0)
                )
                a = (
                    F.scaled_dot_product_attention(q, k, v)
                    .transpose(1, 2)
                    .reshape(n, x.shape[1], 384)
                )
                x = x + fc(a, p + "attn.proj") * w[p + "ls1.gamma"]
                x = (
                    x
                    + fc(F.gelu(fc(ln(x, p + "norm2"), p + "mlp.fc1")), p + "mlp.fc2")
                    * w[p + "ls2.gamma"]
                )
            x = ln(x, "norm").float()
            if not torch.isfinite(x).all():
                raise ValueError("bad activations")
            patches = x[:, 1:]
            return (
                torch.cat((x[:, 0], patches.mean(1)), dim=1).cpu().numpy(),
                patches.half().cpu().numpy(),
            )


def prepare(im):
    if im is None:
        raise ValueError("cannot decode photo")
    h, w = im.shape[:2]
    a = cv2.resize(im, (392, 392), interpolation=cv2.INTER_AREA)
    z = 336 / max(h, w)
    ht = max(1, round(h * z))
    wt = max(1, round(w * z))
    b = np.full((336, 336, 3), 125, np.uint8)
    b[
        (336 - ht) // 2 : (336 - ht) // 2 + ht, (336 - wt) // 2 : (336 - wt) // 2 + wt
    ] = cv2.resize(im, (wt, ht), interpolation=cv2.INTER_AREA)
    return a[:, :, ::-1].copy(), b[:, :, ::-1].copy()


def project(feats, mode):
    x, y = feats
    pools = {
        "shape": (y[:, :384], y[:, 384:]),
        "full": (x[:, :384], x[:, 384:]),
        "both": (x[:, :384], x[:, 384:], y[:, :384], y[:, 384:]),
    }
    return torch.cat([F.normalize(p, dim=1) for p in pools[mode]], dim=1) / math.sqrt(
        len(pools[mode])
    )


def predict(features, m):
    z = project(features, m["mode"]) - m["mean"]
    return F.softmax(
        (F.normalize(z, dim=1) * 10 @ m["w"].T + m["bias"]) / m["temp"], dim=1
    )


def field_net():
    return nn.Sequential(
        nn.Conv2d(384, 48, 1, bias=False),
        nn.BatchNorm2d(48),
        nn.GELU(),
        nn.Dropout2d(0.15),
        nn.Conv2d(48, 32, 3, padding=1, bias=False),
        nn.BatchNorm2d(32),
        nn.GELU(),
        nn.Conv2d(32, 3, 1),
    )


def norm_patch(x, mu, sd):
    return (
        ((x.float() - mu) / sd)
        .clamp_(-5, 5)
        .permute(0, 2, 1)
        .reshape(-1, 384, 28, 28)
        .contiguous()
    )


def load_localizer():
    loc = torch.load(MODELS / "anchors-v1.pt", map_location="cpu", weights_only=True)
    net = field_net()
    net.load_state_dict(loc["state"])
    net.eval()
    return loc, net


def heatmaps(loc, net, patch):
    with torch.no_grad():
        return net(norm_patch(torch.from_numpy(patch), loc["mu"], loc["sd"])).numpy()


def arch():
    return nn.Sequential(
        nn.Conv2d(384, 48, 1),
        nn.GroupNorm(6, 48),
        nn.SiLU(),
        nn.Dropout2d(0.13),
        nn.Conv2d(48, 24, 3, padding=1),
        nn.GroupNorm(4, 24),
        nn.SiLU(),
        nn.Conv2d(24, 3, 1),
    )


def normalize(f, mu, sd):
    return ((f - mu) / sd).clamp(-4, 4).transpose(1, 2).reshape(-1, 384, 28, 28)


class Focus:
    def __init__(self):
        s = torch.load(MODELS / "focus-v4.pt", map_location="cpu", weights_only=True)
        self.net = arch()
        self.net.load_state_dict(s["state"])
        self.net.eval()
        self.mu = s["mean"]
        self.sd = s["sd"]

    @torch.inference_mode()
    def __call__(self, f):
        return (
            self.net(normalize(torch.from_numpy(f).float(), self.mu, self.sd))
            .sigmoid()
            .numpy()
        )


def refine_arch():
    return nn.Sequential(
        nn.Conv2d(384, 64, 1),
        nn.GroupNorm(8, 64),
        nn.SiLU(),
        nn.Dropout2d(0.18),
        nn.Conv2d(64, 36, 3, padding=1),
        nn.GroupNorm(6, 36),
        nn.SiLU(),
        nn.Conv2d(36, 24, 3, padding=2, dilation=2),
        nn.GroupNorm(4, 24),
        nn.SiLU(),
        nn.Conv2d(24, 3, 1),
    )


def normal(f, mu, sd):
    return ((f - mu) / sd).clamp(-4, 4).transpose(1, 2).reshape(-1, 384, 28, 28)


class Refiner:
    def __init__(self):
        s = torch.load(MODELS / "refine.pt", map_location="cpu", weights_only=True)
        self.net = refine_arch()
        self.net.load_state_dict(s["state"])
        self.net.eval()
        self.mu = s["mean"]
        self.sd = s["sd"]

    @torch.inference_mode()
    def __call__(self, f):
        return (
            self.net(normal(torch.from_numpy(f).float(), self.mu, self.sd))
            .sigmoid()
            .numpy()
        )


class TwoSignals:
    def __init__(self):
        self.enc = Encoder("cuda" if torch.cuda.is_available() else "cpu")
        self.loc, self.locnet = load_localizer()
        self.focus = Focus()
        self.extra = Refiner()

    def extract(self, images):
        x, pad = zip(*(prepare(im) for im in images))
        x = np.stack(x)
        feat, patch = self.enc(x)
        heat = heatmaps(self.loc, self.locnet, patch)
        z = np.stack(
            [feat]
            + [
                self.enc(np.ascontiguousarray(np.rot90(x, k, axes=(1, 2))))[0]
                for k in (1, 2, 3)
            ]
        )
        return z, self.enc(np.stack(pad))[0], heat, self.focus(patch), self.extra(patch)
