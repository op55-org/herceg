from typing import Literal

import numpy as np

import herceg as hg
import herceg.express as hx

# Flipper lengths of three penguin species: 600 birds.
rng = np.random.default_rng(1)
species = np.repeat(["Adelie", "Chinstrap", "Gentoo"], 200)
flipper = np.concatenate(
    [rng.normal(190, 6.5, 200), rng.normal(196, 7, 200), rng.normal(217, 6.5, 200)]
)
penguins = {"species": species, "flipper_mm": flipper.round(1)}


def chart(theme: Literal["light", "dark"] = "light") -> hg.Chart:
    return hx.histplot(
        penguins, x="flipper_mm", series="species", kde=True, title="Flipper length", theme=theme
    )
