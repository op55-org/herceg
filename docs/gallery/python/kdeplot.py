from typing import Literal

import numpy as np

import herceg as hg
import herceg.express as hx

# Eruptions of a geyser: waiting time before each and how long it lasted, 270 in two kinds.
rng = np.random.default_rng(2)
short = rng.multivariate_normal([54, 2.0], [[35, 0.8], [0.8, 0.06]], 100, method="cholesky")
long = rng.multivariate_normal([80, 4.3], [[36, 0.9], [0.9, 0.16]], 170, method="cholesky")
eruptions = np.vstack([short, long]).round(2)
geyser = {"waiting_min": eruptions[:, 0], "duration_min": eruptions[:, 1]}


def chart(theme: Literal["light", "dark"] = "light") -> hg.Chart:
    return hx.kdeplot(
        geyser,
        x="waiting_min",
        y="duration_min",
        filled=True,
        levels=5,
        title="Geyser eruptions",
        theme=theme,
    )
