/* one small client for the two places a pre trained model can live:
     ollama : a model running on this computer (private, free, no internet)
     gemini : google's model over the internet (needs a free api key)
   used by the engines (photo.c) and by the answer key tool. */
#ifndef rp_ai_h
#define rp_ai_h

#include <cjson/cJSON.h>
#include "rp.h"

/* a page as a base64 jpeg, no side longer than max_side. w,h receive the size
   of the ORIGINAL page. free() the result. NULL if the page cannot be read */
char *rp_jpeg_base64(const char *pnm_path, int max_side, int *w, int *h);

/* sends the prompt and the pictures, returns the json object the model replied
   with, or NULL with a message a teacher can understand in err */
cJSON *rp_ai_ask(const rp_ai *ai, const char *prompt, char *const *images, int nimages,
                 char *err, size_t errlen);

#endif
