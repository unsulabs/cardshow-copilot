FROM cardshow-kanto:mobile-4289
USER root
COPY --chmod=0755 openshell/cardctl openshell/shopctl /usr/local/bin/
COPY skills /opt/shopkeeper/skills
USER 1000:1000
