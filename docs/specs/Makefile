PDFLATEX = latexmk -pdf

SPECSNUMS = 1 2 3 4 styleguide 2_stepper studio_2 python_1

SPECS = $(SPECSNUMS:%=source_%)

# source_1..4 are now thin `\input javascript_N.tex` shims kept only for the historical PDF URLs
# (see javascript_N.tex) - javascript_1..4 are the real, renamed ("Source" -> "JavaScript") entry
# points and should be used for any new reference.
#
# The stepper and styleguide entries below go the *other*
# way around: source_* still holds the real (unrenamed) content, and javascript_* is a thin
# forwarding alias, so their PDF URLs don't say "source" either, without renaming any of their
# own body text.
JSSPECS = javascript_1 javascript_2 javascript_3 javascript_4 \
	javascript_2_stepper javascript_3_cse javascript_styleguide \
	javascript_editor_shortcuts

PDFSPECS = $(SPECS:%=%.pdf) $(JSSPECS:%=%.pdf)

HELPERSTEX = $(HELPERS:%=source_%.tex)

all: $(PDFSPECS)

%.pdf: %.tex 
	$(PDFLATEX) $*

clean:
	rm -f *~ *.dvi *.aux *.log *.ps *.out *.pdf
